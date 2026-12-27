import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { bearer, clearTestDb, registerUser, startTestDb, stopTestDb } from './helpers.js';

const app = createApp();

beforeAll(startTestDb, 60_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('auth', () => {
  it('registers, returns user + access token, sets httpOnly refresh cookie', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Asha Verma', email: 'Asha@Example.com', password: 'password123' })
      .expect(201);
    expect(res.body.user).toMatchObject({ name: 'Asha Verma', email: 'asha@example.com' });
    expect(res.body.user.id).toBeTruthy();
    expect(typeof res.body.accessToken).toBe('string');
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookie).toContain('refreshToken=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/api/auth');
  });

  it('rejects duplicate email with 409 email_taken', async () => {
    await registerUser(app, { email: 'dup@example.com' });
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Other', email: 'dup@example.com', password: 'password123' })
      .expect(409);
    expect(res.body.error.code).toBe('email_taken');
  });

  it('validates registration input', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: '', email: 'not-an-email', password: '123' })
      .expect(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('logs in with correct password; wrong password and unknown email both 401 invalid_credentials', async () => {
    await registerUser(app, { email: 'login@example.com', password: 'secret123' });
    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'secret123' })
      .expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.body.user.email).toBe('login@example.com');

    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'wrong-pass' })
      .expect(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');

    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'secret123' })
      .expect(401);
    expect(unknown.body.error.code).toBe('invalid_credentials');
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('GET /auth/me requires a valid Bearer token', async () => {
    const user = await registerUser(app);
    await request(app).get('/api/auth/me').expect(401);
    await request(app)
      .get('/api/auth/me')
      .set({ Authorization: 'Bearer garbage' })
      .expect(401);
    const res = await request(app).get('/api/auth/me').set(bearer(user)).expect(200);
    expect(res.body.user.id).toBe(user.id);
  });

  it('refresh rotates the token; reusing the old one revokes all sessions', async () => {
    const user = await registerUser(app);
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', user.cookies)
      .expect(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    expect(refreshed.body.user.id).toBe(user.id);
    const newCookies = refreshed.headers['set-cookie'] as unknown as string[];
    expect(newCookies.join(';')).not.toBe(user.cookies.join(';'));

    // Reuse of the rotated-out token: rejected and revokes everything,
    // including the freshly issued token.
    await request(app).post('/api/auth/refresh').set('Cookie', user.cookies).expect(401);
    await request(app).post('/api/auth/refresh').set('Cookie', newCookies).expect(401);
  });

  it('logout revokes the refresh token and clears the cookie', async () => {
    const user = await registerUser(app);
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', user.cookies)
      .expect(200);
    expect(res.body.ok).toBe(true);
    await request(app).post('/api/auth/refresh').set('Cookie', user.cookies).expect(401);
  });

  it('refresh without cookie is 401', async () => {
    await request(app).post('/api/auth/refresh').expect(401);
  });
});
