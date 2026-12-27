import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../utils/jwt.js';
import { unauthorized } from '../utils/httpError.js';

export interface AuthUser {
  id: string;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// Verifies the Bearer access token and attaches { id, email } to the request.
// Every user-scoped query must filter by req.user.id — ownership isolation is
// enforced in the routes, this middleware only proves identity.
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    next(unauthorized('unauthorized', 'Authentication required'));
    return;
  }
  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, email: payload.email };
    next();
  } catch {
    next(unauthorized('invalid_token', 'Session expired or invalid. Please log in again.'));
  }
}

export function authUserId(req: Request): string {
  if (!req.user) throw unauthorized();
  return req.user.id;
}
