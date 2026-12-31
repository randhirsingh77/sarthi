import { config } from '../config.js';
import { UsageRecord } from '../models/UsageRecord.js';
import { HttpError } from '../utils/httpError.js';

// Daily usage accounting. Dates are Asia/Kolkata calendar days because the
// users are in India — a budget that resets at 5:30 AM IST (UTC midnight)
// would confuse everyone.

export function istDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface UsageSummary {
  date: string;
  tokens: number;
  requests: number;
  costInr: number;
}

export async function getUsageForDate(userId: string, date: string): Promise<UsageSummary> {
  const record = await UsageRecord.findOne({ userId, date }).lean();
  return {
    date,
    tokens: record?.tokens ?? 0,
    requests: record?.requests ?? 0,
    costInr: record?.costInr ?? 0,
  };
}

export async function getTodayUsage(userId: string): Promise<UsageSummary> {
  return getUsageForDate(userId, istDateKey());
}

// Last N IST days including today, oldest first, zero-filled.
export async function getUsageHistory(userId: string, days: number): Promise<UsageSummary[]> {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    keys.push(istDateKey(new Date(Date.now() - i * 24 * 60 * 60 * 1000)));
  }
  const records = await UsageRecord.find({ userId, date: { $in: keys } }).lean();
  const byDate = new Map(records.map((r) => [r.date, r]));
  return keys.map((date) => {
    const r = byDate.get(date);
    return { date, tokens: r?.tokens ?? 0, requests: r?.requests ?? 0, costInr: r?.costInr ?? 0 };
  });
}

export async function recordUsage(
  userId: string,
  delta: { tokens: number; requests: number; costInr: number },
  date: string = istDateKey(),
): Promise<UsageSummary> {
  const record = await UsageRecord.findOneAndUpdate(
    { userId, date },
    {
      $inc: { tokens: delta.tokens, requests: delta.requests, costInr: delta.costInr },
      $setOnInsert: { userId, date },
    },
    { upsert: true, new: true },
  ).lean();
  return {
    date,
    tokens: record?.tokens ?? delta.tokens,
    requests: record?.requests ?? delta.requests,
    costInr: record?.costInr ?? delta.costInr,
  };
}

// A budget reservation taken BEFORE any provider call. The combined
// free-tier ceiling is only ~670 requests/day for the whole app, so budgets
// protect everyone; the error tells the user plainly instead of failing
// mysteriously mid-chat.
//
// Checking the budget and recording usage after the stream ends is not
// enough: concurrent requests would all pass the check before any of them
// recorded anything, overshooting the budget by however many ran at once.
// So reserving increments `requests` in the same atomic update that checks
// the limits — MongoDB applies the conditional increment to the unique
// {userId, date} row one request at a time, and only requests that still
// fit get through. The caller then settles the reservation with the real
// token/cost numbers when the provider answers, or releases it (refunding
// the request) when nothing was generated.
export interface BudgetReservation {
  date: string;
  // Flipped by settle/release so a reservation can never be counted or
  // refunded twice, however the caller's error paths nest.
  done: boolean;
}

function budgetExceeded(kind: 'requests' | 'tokens', budget: number): HttpError {
  return new HttpError(
    429,
    'budget_exceeded',
    kind === 'requests'
      ? `Daily request limit reached (${budget} requests). Free AI quota is shared, so limits reset tomorrow (IST).`
      : `Daily token limit reached (${budget.toLocaleString('en-IN')} tokens). Free AI quota is shared, so limits reset tomorrow (IST).`,
  );
}

export async function reserveDailyBudget(userId: string): Promise<BudgetReservation> {
  const tokenBudget = config.dailyTokenBudget();
  const requestBudget = config.dailyRequestBudget();
  const date = istDateKey();

  // Make sure today's row exists first, so the conditional update below
  // never needs an upsert (an upsert whose filter does not match would try
  // to insert a second row and hit the unique index instead of reporting
  // "over budget"). Two first-requests racing here can still collide on
  // that index; the loser just proceeds to the conditional update.
  try {
    await UsageRecord.updateOne(
      { userId, date },
      { $setOnInsert: { userId, date, tokens: 0, requests: 0, costInr: 0 } },
      { upsert: true },
    );
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
  }

  const filter: Record<string, unknown> = { userId, date };
  if (requestBudget > 0) filter.requests = { $lt: requestBudget };
  if (tokenBudget > 0) filter.tokens = { $lt: tokenBudget };
  const reserved = await UsageRecord.findOneAndUpdate(
    filter,
    { $inc: { requests: 1 } },
    { new: true },
  ).lean();
  if (reserved) return { date, done: false };

  // Nothing matched: the row exists but a limit is already reached. Read it
  // back only to say which limit, requests first (as before).
  const today = await getUsageForDate(userId, date);
  if (requestBudget > 0 && today.requests >= requestBudget) {
    throw budgetExceeded('requests', requestBudget);
  }
  throw budgetExceeded('tokens', tokenBudget);
}

// The provider answered: add the real tokens/cost to the reserved request.
// Settled against the reservation's date, so a stream that crosses IST
// midnight still lands on the day it was budgeted against.
export async function settleReservation(
  userId: string,
  reservation: BudgetReservation,
  delta: { tokens: number; costInr: number },
): Promise<UsageSummary> {
  if (reservation.done) return getUsageForDate(userId, reservation.date);
  reservation.done = true;
  return recordUsage(
    userId,
    { tokens: delta.tokens, requests: 0, costInr: delta.costInr },
    reservation.date,
  );
}

// Nothing was generated (provider failure, client stopped before any text,
// request rejected after reserving): give the reserved request back.
// Best-effort — a failed refund leaks one request from today's budget,
// which is better than masking the original error with a refund error.
export async function releaseReservation(
  userId: string,
  reservation: BudgetReservation,
): Promise<void> {
  if (reservation.done) return;
  reservation.done = true;
  try {
    await UsageRecord.updateOne(
      { userId, date: reservation.date, requests: { $gt: 0 } },
      { $inc: { requests: -1 } },
    );
  } catch {
    // See above: never let the refund replace the caller's real outcome.
  }
}
