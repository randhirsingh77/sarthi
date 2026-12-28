import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler } from '../middleware/errors.js';
import { authUserId, requireAuth } from '../middleware/auth.js';
import { ipAndEmailKey, rateLimit } from '../middleware/rateLimit.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { User, type UserDoc, type UserFields } from '../models/User.js';
import { HttpError, unauthorized } from '../utils/httpError.js';
import {
  REFRESH_TOKEN_TTL_MS,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';

// Access token (15 min JWT) is returned in JSON and kept in memory by the
// client. Refresh token (30 days) travels only in an httpOnly cookie scoped
// to /api/auth, rotates on every use, and reuse of a rotated token revokes
// all of the user's sessions (stolen-token detection).

const router = Router();

// Auth endpoints are the brute-force surface, so each is rate limited per
// IP (login also per IP+email, counting failed attempts only). Limits are
// env-tunable; see config.ts.
const registerLimiter = rateLimit({
  windowMs: config.authRateLimitWindowMs,
  max: config.authRegisterRateLimitMax,
});
const loginIpLimiter = rateLimit({
  windowMs: config.authRateLimitWindowMs,
  max: config.authLoginIpRateLimitMax,
  refundOnSuccess: true,
});
const loginLimiter = rateLimit({
  windowMs: config.authRateLimitWindowMs,
  max: config.authLoginRateLimitMax,
  keyGenerator: ipAndEmailKey,
  refundOnSuccess: true,
});
const refreshLimiter = rateLimit({
  windowMs: config.authRateLimitWindowMs,
  max: config.authRefreshRateLimitMax,
});

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(200),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required').max(200),
});

function publicUser(user: Pick<UserFields, '_id' | 'name' | 'email'>) {
  return { id: user._id.toString(), name: user.name, email: user.email };
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie('refreshToken', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_TTL_MS,
    secure: config.isProduction(),
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie('refreshToken', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/auth',
    secure: config.isProduction(),
  });
}

async function issueSession(res: Response, user: UserDoc): Promise<string> {
  const { token, expiresAt } = signRefreshToken(user._id.toString());
  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(token),
    expiresAt,
    revokedAt: null,
  });
  setRefreshCookie(res, token);
  return signAccessToken(user._id.toString(), user.email);
}

router.post(
  '/register',
  registerLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const body = registerSchema.parse(req.body);
    const existing = await User.findOne({ email: body.email }).lean();
    if (existing) {
      throw new HttpError(409, 'email_taken', 'An account with this email already exists');
    }
    const passwordHash = await bcrypt.hash(body.password, 10);
    let user: UserDoc;
    try {
      user = await User.create({ name: body.name, email: body.email, passwordHash });
    } catch (err) {
      // Unique-index race between the check above and the insert.
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000) {
        throw new HttpError(409, 'email_taken', 'An account with this email already exists');
      }
      throw err;
    }
    const accessToken = await issueSession(res, user);
    res.status(201).json({ user: publicUser(user), accessToken });
  }),
);

router.post(
  '/login',
  loginIpLimiter,
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const body = loginSchema.parse(req.body);
    const user = await User.findOne({ email: body.email });
    // Same error whether the email exists or not, so accounts cannot be
    // enumerated by probing login.
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      throw unauthorized('invalid_credentials', 'Invalid email or password');
    }
    const accessToken = await issueSession(res, user);
    res.json({ user: publicUser(user), accessToken });
  }),
);

router.post(
  '/refresh',
  refreshLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const token = (req.cookies as Record<string, string> | undefined)?.refreshToken;
    if (!token) throw unauthorized('invalid_refresh_token', 'Session expired. Please log in again.');

    let userId: string;
    try {
      userId = verifyRefreshToken(token).sub;
    } catch {
      clearRefreshCookie(res);
      throw unauthorized('invalid_refresh_token', 'Session expired. Please log in again.');
    }

    const record = await RefreshToken.findOne({ tokenHash: hashToken(token) });
    if (!record || record.userId.toString() !== userId) {
      clearRefreshCookie(res);
      throw unauthorized('invalid_refresh_token', 'Session expired. Please log in again.');
    }
    if (record.revokedAt) {
      // A rotated-out token was presented again: treat as theft and revoke
      // every session for this user.
      await RefreshToken.updateMany(
        { userId: record.userId, revokedAt: null },
        { revokedAt: new Date() },
      );
      clearRefreshCookie(res);
      throw unauthorized('refresh_token_reused', 'Session revoked for security. Please log in again.');
    }
    if (record.expiresAt.getTime() < Date.now()) {
      clearRefreshCookie(res);
      throw unauthorized('invalid_refresh_token', 'Session expired. Please log in again.');
    }

    const user = await User.findById(record.userId);
    if (!user) {
      clearRefreshCookie(res);
      throw unauthorized('invalid_refresh_token', 'Session expired. Please log in again.');
    }

    // Rotate: the presented token can never be used again.
    record.revokedAt = new Date();
    await record.save();
    const accessToken = await issueSession(res, user);
    res.json({ user: publicUser(user), accessToken });
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req: Request, res: Response) => {
    const token = (req.cookies as Record<string, string> | undefined)?.refreshToken;
    if (token) {
      await RefreshToken.updateOne(
        { tokenHash: hashToken(token), revokedAt: null },
        { revokedAt: new Date() },
      );
    }
    clearRefreshCookie(res);
    res.json({ ok: true });
  }),
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const user = await User.findById(authUserId(req)).lean();
    if (!user) throw unauthorized('invalid_token', 'Session expired or invalid. Please log in again.');
    res.json({ user: publicUser(user) });
  }),
);

export default router;
