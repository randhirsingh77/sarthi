import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import type { Express } from 'express';

// Test environment: demo mode (no provider keys), fixed JWT secrets, and an
// in-memory MongoDB. If a system mongod binary is available it is used so
// tests never download anything.
const SYSTEM_MONGOD =
  '/home/hatch/workspace/.bin/mongo/mongodb-linux-x86_64-ubuntu2204-7.0.24/bin/mongod';
if (!process.env.MONGOMS_SYSTEM_BINARY && existsSync(SYSTEM_MONGOD)) {
  process.env.MONGOMS_SYSTEM_BINARY = SYSTEM_MONGOD;
}
delete process.env.GEMINI_API_KEY;
delete process.env.GROQ_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.DAILY_TOKEN_BUDGET;
delete process.env.DAILY_REQUEST_BUDGET;
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';

let memoryServer: MongoMemoryServer | null = null;

export async function startTestDb(): Promise<void> {
  memoryServer = await MongoMemoryServer.create();
  await mongoose.connect(memoryServer.getUri());
}

export async function stopTestDb(): Promise<void> {
  await mongoose.disconnect();
  await memoryServer?.stop();
  memoryServer = null;
}

export async function clearTestDb(): Promise<void> {
  const collections = mongoose.connection.collections;
  for (const collection of Object.values(collections)) {
    await collection.deleteMany({});
  }
}

export interface TestUser {
  id: string;
  name: string;
  email: string;
  accessToken: string;
  cookies: string[];
}

let userCounter = 0;

export async function registerUser(
  app: Express,
  overrides: { name?: string; email?: string; password?: string } = {},
): Promise<TestUser> {
  userCounter += 1;
  const email = overrides.email ?? `user${userCounter}-${Date.now()}@example.com`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({
      name: overrides.name ?? 'Test User',
      email,
      password: overrides.password ?? 'password123',
    })
    .expect(201);
  const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
  return {
    id: res.body.user.id,
    name: res.body.user.name,
    email: res.body.user.email,
    accessToken: res.body.accessToken,
    cookies: setCookie ?? [],
  };
}

export function bearer(user: TestUser): { Authorization: string } {
  return { Authorization: `Bearer ${user.accessToken}` };
}

export interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

export function parseSse(text: string): SseEvent[] {
  const events: SseEvent[] = [];
  for (const block of text.split('\n\n')) {
    const lines = block.split('\n').filter(Boolean);
    const eventLine = lines.find((l) => l.startsWith('event:'));
    const dataLine = lines.find((l) => l.startsWith('data:'));
    if (!eventLine || !dataLine) continue;
    events.push({
      event: eventLine.slice(6).trim(),
      data: JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>,
    });
  }
  return events;
}
