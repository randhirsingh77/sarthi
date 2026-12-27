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
): Promise<UsageSummary> {
  const date = istDateKey();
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

// Checked BEFORE any provider call. The combined free-tier ceiling is only
// ~670 requests/day for the whole app, so budgets protect everyone; the
// error tells the user plainly instead of failing mysteriously mid-chat.
export async function assertWithinBudget(userId: string): Promise<void> {
  const tokenBudget = config.dailyTokenBudget();
  const requestBudget = config.dailyRequestBudget();
  if (tokenBudget <= 0 && requestBudget <= 0) return;
  const today = await getTodayUsage(userId);
  if (requestBudget > 0 && today.requests >= requestBudget) {
    throw new HttpError(
      429,
      'budget_exceeded',
      `Daily request limit reached (${requestBudget} requests). Free AI quota is shared, so limits reset tomorrow (IST).`,
    );
  }
  if (tokenBudget > 0 && today.tokens >= tokenBudget) {
    throw new HttpError(
      429,
      'budget_exceeded',
      `Daily token limit reached (${tokenBudget.toLocaleString('en-IN')} tokens). Free AI quota is shared, so limits reset tomorrow (IST).`,
    );
  }
}
