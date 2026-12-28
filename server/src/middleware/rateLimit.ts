import type { NextFunction, Request, RequestHandler, Response } from 'express';

// Dependency-free in-memory rate limiter for the auth endpoints. A sliding
// window of request timestamps is kept per key; once a key has `max`
// requests inside `windowMs`, further requests get a 429 in the usual API
// error shape plus a Retry-After header.
//
// In-memory is deliberate: this runs as a single free-tier instance, so a
// shared store would be extra infrastructure for no gain. The trade-off is
// that limits reset on restart and are per-instance if it ever scales out.
//
// `max`/`windowMs` may be functions so env config is read per request
// (config.ts reads env lazily). A max of 0 or less disables the limiter.

export interface RateLimitOptions {
  windowMs: number | (() => number);
  max: number | (() => number);
  // Defaults to the client IP. Return null to skip limiting this request.
  keyGenerator?: (req: Request) => string | null;
  // When true, a request is counted up front (so a concurrent burst cannot
  // all slip through) but refunded if it succeeds. Used for login, where
  // only failed attempts should eat into the budget.
  refundOnSuccess?: boolean;
  message?: string;
}

function resolve(value: number | (() => number)): number {
  return typeof value === 'function' ? value() : value;
}

export function rateLimit(options: RateLimitOptions): RequestHandler {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const max = resolve(options.max);
    const windowMs = resolve(options.windowMs);
    if (max <= 0 || windowMs <= 0) {
      next();
      return;
    }

    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : (req.ip ?? req.socket.remoteAddress ?? 'unknown');
    if (!key) {
      next();
      return;
    }

    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);

    if (recent.length >= max) {
      hits.set(key, recent);
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'rate_limited',
          message: options.message ?? 'Too many attempts. Please wait a bit and try again.',
        },
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    // Bound memory: keys are only pruned when seen again, so sweep expired
    // ones if the map grows large (e.g. many distinct IPs probing login).
    if (hits.size > 10_000) {
      for (const [k, times] of hits) {
        const kept = times.filter((t) => t > cutoff);
        if (kept.length === 0) hits.delete(k);
        else hits.set(k, kept);
      }
    }

    if (options.refundOnSuccess) {
      res.on('finish', () => {
        if (res.statusCode >= 400) return;
        const times = hits.get(key);
        if (!times) return;
        const idx = times.indexOf(now);
        if (idx !== -1) times.splice(idx, 1);
        if (times.length === 0) hits.delete(key);
      });
    }

    next();
  };
}

// Login key: IP + email, so one attacker cannot lock a victim out from
// everywhere, and rotating IPs still hits the per-IP limiter separately.
// The email is read from the raw body before validation; a missing or
// non-string email falls back to IP-only for this limiter.
export function ipAndEmailKey(req: Request): string {
  const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const email =
    typeof req.body === 'object' && req.body !== null && typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
  return email ? `${ip}|${email}` : ip;
}
