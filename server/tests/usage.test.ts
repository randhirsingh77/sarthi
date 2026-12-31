import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { UsageRecord } from '../src/models/UsageRecord.js';
import {
  getTodayUsage,
  istDateKey,
  releaseReservation,
  reserveDailyBudget,
  settleReservation,
} from '../src/services/usage.js';
import { HttpError } from '../src/utils/httpError.js';
import { clearTestDb, startTestDb, stopTestDb } from './helpers.js';

// Daily budget reservations: the request is counted atomically BEFORE the
// provider call, so concurrent requests cannot all slip past the check.

function setBudgets(requests: number, tokens: number): void {
  process.env.DAILY_REQUEST_BUDGET = String(requests);
  process.env.DAILY_TOKEN_BUDGET = String(tokens);
}

const newUserId = () => new mongoose.Types.ObjectId().toString();

beforeAll(startTestDb);
afterAll(stopTestDb);
afterEach(async () => {
  delete process.env.DAILY_REQUEST_BUDGET;
  delete process.env.DAILY_TOKEN_BUDGET;
  await clearTestDb();
});

describe('reserveDailyBudget', () => {
  it('lets only one of many concurrent requests take the last slot', async () => {
    setBudgets(3, 0);
    const userId = newUserId();
    // Already at cap - 1 before the burst.
    await UsageRecord.create({ userId, date: istDateKey(), requests: 2, tokens: 0, costInr: 0 });

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => reserveDailyBudget(userId)),
    );

    const granted = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(granted).toHaveLength(1);
    expect(refused).toHaveLength(4);
    for (const r of refused) {
      const err = (r as PromiseRejectedResult).reason as HttpError;
      expect(err).toBeInstanceOf(HttpError);
      expect(err.status).toBe(429);
      expect(err.code).toBe('budget_exceeded');
    }
    expect((await getTodayUsage(userId)).requests).toBe(3);
  });

  it('handles concurrent first requests of the day without duplicate rows', async () => {
    setBudgets(2, 0);
    const userId = newUserId();

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => reserveDailyBudget(userId)),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2);
    expect(await UsageRecord.countDocuments({ userId })).toBe(1);
    expect((await getTodayUsage(userId)).requests).toBe(2);
  });

  it('refuses on the token budget without counting a request', async () => {
    setBudgets(100, 1_000);
    const userId = newUserId();
    await UsageRecord.create({
      userId,
      date: istDateKey(),
      requests: 1,
      tokens: 1_000,
      costInr: 0,
    });

    await expect(reserveDailyBudget(userId)).rejects.toMatchObject({
      status: 429,
      code: 'budget_exceeded',
    });
    expect((await getTodayUsage(userId)).requests).toBe(1);
  });

  it('still counts requests when both budgets are unlimited', async () => {
    setBudgets(0, 0);
    const userId = newUserId();

    await reserveDailyBudget(userId);
    await reserveDailyBudget(userId);

    expect((await getTodayUsage(userId)).requests).toBe(2);
  });
});

describe('settle and release', () => {
  it('settles tokens and cost once, on top of the reserved request', async () => {
    setBudgets(100, 200_000);
    const userId = newUserId();
    const reservation = await reserveDailyBudget(userId);

    const settled = await settleReservation(userId, reservation, { tokens: 120, costInr: 0.5 });
    expect(settled.requests).toBe(1);
    expect(settled.tokens).toBe(120);
    expect(settled.costInr).toBe(0.5);

    // A second settle or a late release must not double-count or refund.
    await settleReservation(userId, reservation, { tokens: 120, costInr: 0.5 });
    await releaseReservation(userId, reservation);
    const today = await getTodayUsage(userId);
    expect(today.requests).toBe(1);
    expect(today.tokens).toBe(120);
  });

  it('releasing refunds the request so the slot can be taken again', async () => {
    setBudgets(1, 0);
    const userId = newUserId();
    const first = await reserveDailyBudget(userId);
    await expect(reserveDailyBudget(userId)).rejects.toMatchObject({ status: 429 });

    await releaseReservation(userId, first);
    expect((await getTodayUsage(userId)).requests).toBe(0);

    const second = await reserveDailyBudget(userId);
    // Releasing the old reservation again must not refund the new one.
    await releaseReservation(userId, first);
    expect((await getTodayUsage(userId)).requests).toBe(1);
    await releaseReservation(userId, second);
    expect((await getTodayUsage(userId)).requests).toBe(0);
  });
});
