import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

// Access tokens are short-lived JWTs kept in memory by the client.
// Refresh tokens are JWTs too, but only their SHA-256 hash is stored in the
// database, so a database leak does not leak usable sessions, and rotation /
// reuse detection can be enforced server-side.

export interface AccessTokenPayload {
  sub: string;
  email: string;
}

export function signAccessToken(userId: string, email: string): string {
  const payload: AccessTokenPayload = { sub: userId, email };
  return jwt.sign(payload, config.jwtSecret(), { expiresIn: '15m' });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, config.jwtSecret());
  if (typeof decoded === 'string' || !decoded.sub || typeof decoded.email !== 'string') {
    throw new Error('Malformed access token');
  }
  return { sub: String(decoded.sub), email: decoded.email };
}

export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function signRefreshToken(userId: string): { token: string; expiresAt: Date } {
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
  const token = jwt.sign(
    { sub: userId, jti: randomBytes(16).toString('hex') },
    config.jwtRefreshSecret(),
    { expiresIn: '30d' },
  );
  return { token, expiresAt };
}

export function verifyRefreshToken(token: string): { sub: string } {
  const decoded = jwt.verify(token, config.jwtRefreshSecret());
  if (typeof decoded === 'string' || !decoded.sub) {
    throw new Error('Malformed refresh token');
  }
  return { sub: String(decoded.sub) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
