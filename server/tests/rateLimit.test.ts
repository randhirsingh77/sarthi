import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { ipAndEmailKey, rateLimit } from '../src/middleware/rateLimit.js';
import { clearTestDb, registerUser, startTestDb, stopTestDb } from './helpers.js';

describe('rateLimit middleware', () => {
  it('allows up to max requests, then 429s in the API error shape with Retry-After', async () => {
    const app = express();
    app.use(express.json());
    app.post('/try', rateLimit({ windowMs: 60_000, max: 2 }), (_req, res) => {
      res.json({ ok: true });
    });

    await request(app).post('/try').expect(200);
    await request(app).post('/try').expect(200);
    const blocked = await request(app).post('/try').expect(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(blocked.body.error.message).toBeTruthy();
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('lets requests through again once the window slides past', async () => {
    const app = express();
    app.use(express.json());
    app.post('/try', rateLimit({ windowMs: 80, max: 1 }), (_req, res) => {
      res.json({ ok: true });
    });

    await request(app).post('/try').expect(200);
    await request(app).post('/try').expect(429);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await request(app).post('/try').expect(200);
  });

  it('keys login attempts by IP + email, so other emails are unaffected', async () => {
    const app = express();
    app.use(express.json());
    app.post(
      '/try',
      rateLimit({ windowMs: 60_000, max: 1, keyGenerator: ipAndEmailKey }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );

    await request(app).post('/try').send({ email: 'a@example.com' }).expect(200);
    await request(app).post('/try').send({ email: 'A@example.com' }).expect(429);
    await request(app).post('/try').send({ email: 'b@example.com' }).expect(200);
  });

  it('refunds successful requests when refundOnSuccess is set', async () => {
    const app = express();
    app.use(express.json());
    app.post(
      '/try',
      rateLimit({ windowMs: 60_000, max: 2, refundOnSuccess: true }),
      (req, res) => {
        if (req.body?.fail) {
          res.status(401).json({ error: { code: 'no', message: 'no' } });
          return;
        }
        res.json({ ok: true });
      },
    );

    // Successes never consume the budget.
    await request(app).post('/try').send({}).expect(200);
    await request(app).post('/try').send({}).expect(200);
    await request(app).post('/try').send({}).expect(200);
    // Two failures fill it; the next attempt is blocked even if correct.
    await request(app).post('/try').send({ fail: true }).expect(401);
    await request(app).post('/try').send({ fail: true }).expect(401);
    await request(app).post('/try').send({}).expect(429);
  });

  it('is disabled when max is 0', async () => {
    const app = express();
    app.use(express.json());
    app.post('/try', rateLimit({ windowMs: 60_000, max: 0 }), (_req, res) => {
      res.json({ ok: true });
    });

    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/try').expect(200);
    }
  });
});

describe('auth endpoint rate limiting', () => {
  const app = createApp();

  beforeAll(async () => {
    await startTestDb();
  });
  afterAll(async () => {
    await stopTestDb();
  });
  afterEach(async () => {
    delete process.env.AUTH_LOGIN_RATE_LIMIT_MAX;
    await clearTestDb();
  });

  it('blocks repeated failed logins for one email with 429', async () => {
    process.env.AUTH_LOGIN_RATE_LIMIT_MAX = '3';
    await registerUser(app, { email: 'limited@example.com', password: 'secret123' });

    for (let i = 0; i < 3; i += 1) {
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'limited@example.com', password: 'wrong-pass' })
        .expect(401);
    }
    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: 'limited@example.com', password: 'secret123' })
      .expect(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(blocked.headers['retry-after']).toBeTruthy();

    // A different email from the same IP is not locked out by this limiter.
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'someone-else@example.com', password: 'wrong-pass' })
      .expect(401);
  });

  it('does not count successful logins toward the limit', async () => {
    process.env.AUTH_LOGIN_RATE_LIMIT_MAX = '2';
    await registerUser(app, { email: 'happy@example.com', password: 'secret123' });

    for (let i = 0; i < 4; i += 1) {
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'happy@example.com', password: 'secret123' })
        .expect(200);
    }
  });
});
