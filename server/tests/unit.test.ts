import { afterEach, describe, expect, it } from 'vitest';
import {
  findEntry,
  getCatalog,
  isDemoMode,
  isEntryAvailable,
} from '../src/providers/catalog.js';
import { buildFallbackChain, pickModel, streamWithFallback } from '../src/providers/index.js';
import { ProviderError, type ProviderAdapter } from '../src/providers/types.js';
import { approxTokens, estimateCostInr } from '../src/services/cost.js';
import { classifyTier, truncateHistory } from '../src/services/router.js';
import { deriveTitle } from '../src/services/title.js';
import { parseAnalysisReply } from '../src/routes/tools.js';

afterEach(() => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
});

describe('cost math', () => {
  it('estimates INR cost from per-1M prices', () => {
    const entry = { priceInrPer1M: { input: 10, output: 40 } };
    // 100k input = ₹1, 50k output = ₹2
    expect(estimateCostInr(entry, 100_000, 50_000)).toBe(3);
    expect(estimateCostInr(entry, 0, 0)).toBe(0);
    expect(estimateCostInr({ priceInrPer1M: { input: 0, output: 0 } }, 999_999, 999_999)).toBe(0);
  });

  it('approximates tokens as chars/4', () => {
    expect(approxTokens('abcd')).toBe(1);
    expect(approxTokens('abcde')).toBe(2);
    expect(approxTokens('')).toBe(0);
  });
});

describe('router heuristic', () => {
  it('routes simple questions to fast tier', () => {
    expect(classifyTier('What is photosynthesis?')).toBe('fast');
    expect(classifyTier('Explain the water cycle in short')).toBe('fast');
    expect(classifyTier('hi')).toBe('fast');
  });

  it('routes coding and math to strong tier', () => {
    expect(classifyTier('Write a function to reverse a linked list')).toBe('strong');
    expect(classifyTier('```js\nconst x = 1\n``` why does this fail?')).toBe('strong');
    expect(classifyTier('Prove that sqrt(2) is irrational, give a proof')).toBe('strong');
    expect(classifyTier('Find the derivative of x^3')).toBe('strong');
  });

  it('routes long messages, exam-13 and mock interview to strong', () => {
    expect(classifyTier('a'.repeat(1201))).toBe('strong');
    expect(classifyTier('Explain OS', { mode: 'exam-13' })).toBe('strong');
    expect(classifyTier('start', { presetId: 'mock-interview' })).toBe('strong');
    expect(classifyTier('Explain OS', { mode: 'exam-5' })).toBe('fast');
  });
});

describe('truncateHistory', () => {
  it('keeps system + latest and drops oldest over budget', () => {
    const messages = [
      { role: 'system' as const, content: 'sys' },
      { role: 'user' as const, content: 'x'.repeat(400) },
      { role: 'assistant' as const, content: 'y'.repeat(400) },
      { role: 'user' as const, content: 'latest question' },
    ];
    const trimmed = truncateHistory(messages, 50);
    expect(trimmed[0]?.role).toBe('system');
    expect(trimmed[trimmed.length - 1]?.content).toBe('latest question');
    expect(trimmed.length).toBeLessThan(messages.length);
  });

  it('keeps everything when under budget', () => {
    const messages = [
      { role: 'system' as const, content: 'sys' },
      { role: 'user' as const, content: 'hello' },
    ];
    expect(truncateHistory(messages, 100_000)).toHaveLength(2);
  });
});

describe('deriveTitle', () => {
  it('trims whitespace and caps at ~48 chars without a provider call', () => {
    expect(deriveTitle('  What   is\n photosynthesis? ')).toBe('What is photosynthesis?');
    const long = deriveTitle('word '.repeat(30));
    expect(long.length).toBeLessThanOrEqual(48);
    expect(long.endsWith('…')).toBe(true);
    expect(deriveTitle('   ')).toBe('New chat');
  });
});

describe('catalog availability', () => {
  it('demo mode with no keys: mock listed and available, others not', () => {
    expect(isDemoMode()).toBe(true);
    const catalog = getCatalog();
    expect(catalog[0]?.id).toBe('auto');
    const mock = findEntry('mock-demo');
    expect(mock).toBeDefined();
    expect(isEntryAvailable(mock!)).toBe(true);
    expect(isEntryAvailable(findEntry('gemini-flash-lite')!)).toBe(false);
    expect(isEntryAvailable(findEntry('groq-oss-120b')!)).toBe(false);
  });

  it('with a Gemini key: gemini available, mock disappears, demo off', () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    expect(isDemoMode()).toBe(false);
    expect(isEntryAvailable(findEntry('gemini-flash-lite')!)).toBe(true);
    expect(findEntry('mock-demo')).toBeUndefined();
    expect(isEntryAvailable(findEntry('groq-oss-20b')!)).toBe(false);
  });

  it('model ids are env-overridable', () => {
    process.env.GEMINI_MODEL_FAST = 'some-other-model';
    expect(findEntry('gemini-flash-lite')?.modelId).toBe('some-other-model');
    delete process.env.GEMINI_MODEL_FAST;
  });
});

describe('pickModel / smart routing', () => {
  it('auto in demo mode picks mock for both tiers', () => {
    expect(pickModel({ requested: 'auto', message: 'hello' }).entry.id).toBe('mock-demo');
    expect(
      pickModel({ requested: 'auto', message: 'write code for sorting' }).entry.id,
    ).toBe('mock-demo');
  });

  it('auto fast prefers gemini-flash-lite, strong prefers groq-oss-120b', () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    process.env.GROQ_API_KEY = 'test-key-not-real';
    process.env.OPENROUTER_API_KEY = 'test-key-not-real';
    expect(pickModel({ requested: 'auto', message: 'hello' }).entry.id).toBe('gemini-flash-lite');
    expect(pickModel({ requested: 'auto', message: 'debug this python function' }).entry.id).toBe(
      'groq-oss-120b',
    );
  });

  it('auto never picks the rationed model', () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    const pick = pickModel({ requested: 'auto', message: 'x'.repeat(5000) });
    expect(pick.entry.id).not.toBe('gemini-helium');
    expect(pick.entry.rationed).toBeFalsy();
  });

  it('explicit available model is honoured, including rationed', () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    const pick = pickModel({ requested: 'gemini-helium', message: 'hello' });
    expect(pick.entry.id).toBe('gemini-helium');
    expect(pick.routed).toBe(false);
  });

  it('explicit unconfigured model falls back in provider order', () => {
    process.env.GROQ_API_KEY = 'test-key-not-real';
    process.env.OPENROUTER_API_KEY = 'test-key-not-real';
    // Gemini not configured: groq is next in provider order, same tier.
    const pick = pickModel({ requested: 'gemini-flash-lite', message: 'hello' });
    expect(pick.entry.id).toBe('groq-oss-20b');
    expect(pick.routed).toBe(true);
  });
});

describe('provider fallback', () => {
  function fakeAdapter(
    provider: ProviderAdapter['provider'],
    behaviour: 'fail-retryable' | 'fail-hard' | 'ok',
  ): ProviderAdapter {
    return {
      provider,
      async *stream() {
        if (behaviour === 'fail-retryable') {
          throw new ProviderError(provider, 'quota', { status: 429 });
        }
        if (behaviour === 'fail-hard') {
          throw new ProviderError(provider, 'bad request', { status: 400 });
        }
        yield { type: 'token' as const, text: `from-${provider}` };
        yield { type: 'usage' as const, promptTokens: 3, completionTokens: 2 };
      },
    };
  }

  it('falls back to next provider on retryable error before first token', async () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    process.env.GROQ_API_KEY = 'test-key-not-real';
    const primary = findEntry('gemini-flash-lite')!;
    const adapters: Record<string, ProviderAdapter> = {
      gemini: fakeAdapter('gemini', 'fail-retryable'),
      groq: fakeAdapter('groq', 'ok'),
    };
    const events = [];
    for await (const event of streamWithFallback({
      entry: primary,
      routed: false,
      messages: [{ role: 'user', content: 'hi' }],
      adapterFor: (p) => adapters[p]!,
    })) {
      events.push(event);
    }
    const meta = events.find((e) => e.type === 'meta');
    expect(meta?.type === 'meta' && meta.entry.provider).toBe('groq');
    expect(meta?.type === 'meta' && meta.routed).toBe(true);
    expect(events.some((e) => e.type === 'token' && e.text === 'from-groq')).toBe(true);
  });

  it('does not fall back on non-retryable error', async () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    process.env.GROQ_API_KEY = 'test-key-not-real';
    const primary = findEntry('gemini-flash-lite')!;
    const adapters: Record<string, ProviderAdapter> = {
      gemini: fakeAdapter('gemini', 'fail-hard'),
      groq: fakeAdapter('groq', 'ok'),
    };
    await expect(async () => {
      for await (const _event of streamWithFallback({
        entry: primary,
        routed: false,
        messages: [{ role: 'user', content: 'hi' }],
        adapterFor: (p) => adapters[p]!,
      })) {
        // consume
      }
    }).rejects.toThrow('bad request');
  });

  it('times out a hung provider and falls back before the first token', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'test-groq-key';
    let primarySignal: AbortSignal | undefined;
    const hung: ProviderAdapter = {
      provider: 'gemini',
      async *stream(req) {
        primarySignal = req.signal;
        // Accepts the request, never sends anything, ignores its signal.
        await new Promise(() => undefined);
        yield { type: 'token' as const, text: 'never' };
      },
    };
    const adapters: Record<string, ProviderAdapter> = {
      gemini: hung,
      groq: fakeAdapter('groq', 'ok'),
    };
    const events = [];
    for await (const event of streamWithFallback({
      entry: findEntry('gemini-flash-lite')!,
      routed: false,
      messages: [{ role: 'user', content: 'hi' }],
      adapterFor: (p) => adapters[p]!,
      firstTokenTimeoutMs: 20,
    })) {
      events.push(event);
    }
    const meta = events.find((e) => e.type === 'meta');
    expect(meta?.type === 'meta' && meta.entry.provider).toBe('groq');
    expect(events.some((e) => e.type === 'token' && e.text === 'from-groq')).toBe(true);
    // The hung attempt's fetch signal was aborted, not just abandoned.
    expect(primarySignal?.aborted).toBe(true);
  });

  it('surfaces an idle timeout mid-stream instead of hanging', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    const stalls: ProviderAdapter = {
      provider: 'gemini',
      async *stream() {
        yield { type: 'token' as const, text: 'partial' };
        await new Promise(() => undefined);
        yield { type: 'token' as const, text: 'never' };
      },
    };
    const seen: string[] = [];
    await expect(async () => {
      for await (const event of streamWithFallback({
        entry: findEntry('gemini-flash-lite')!,
        routed: false,
        messages: [{ role: 'user', content: 'hi' }],
        adapterFor: () => stalls,
        chain: [findEntry('gemini-flash-lite')!],
        idleTimeoutMs: 20,
      })) {
        if (event.type === 'token') seen.push(event.text);
      }
    }).rejects.toThrow('timed out waiting for next token');
    expect(seen).toEqual(['partial']);
  });

  it('client abort ends a hung stream without falling back', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'test-groq-key';
    const controller = new AbortController();
    let groqCalled = false;
    const hung: ProviderAdapter = {
      provider: 'gemini',
      async *stream() {
        setTimeout(() => controller.abort(), 10);
        await new Promise(() => undefined);
        yield { type: 'token' as const, text: 'never' };
      },
    };
    const adapters: Record<string, ProviderAdapter> = {
      gemini: hung,
      groq: {
        provider: 'groq',
        async *stream() {
          groqCalled = true;
          yield { type: 'token' as const, text: 'from-groq' };
        },
      },
    };
    await expect(async () => {
      for await (const _event of streamWithFallback({
        entry: findEntry('gemini-flash-lite')!,
        routed: false,
        messages: [{ role: 'user', content: 'hi' }],
        signal: controller.signal,
        adapterFor: (p) => adapters[p]!,
        firstTokenTimeoutMs: 5_000,
      })) {
        // consume
      }
    }).rejects.toMatchObject({ name: 'AbortError' });
    expect(groqCalled).toBe(false);
  });

  it('fallback chain has one entry per provider, primary first', () => {
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    process.env.GROQ_API_KEY = 'test-key-not-real';
    process.env.OPENROUTER_API_KEY = 'test-key-not-real';
    const chain = buildFallbackChain(findEntry('groq-oss-120b')!);
    expect(chain.map((e) => e.provider)).toEqual(['groq', 'gemini', 'openrouter']);
    // Same-tier preference: gemini has no non-rationed strong model, so fast.
    expect(chain[1]?.id).toBe('gemini-flash-lite');
  });
});

describe('parseAnalysisReply', () => {
  it('parses clean JSON and clamps score', () => {
    const parsed = parseAnalysisReply(
      '{"score": 140, "matchedSkills": ["React"], "missingSkills": ["SQL"], "fixes": ["Add SQL"], "summary": "Good"}',
    );
    expect(parsed.score).toBe(100);
    expect(parsed.matchedSkills).toEqual(['React']);
  });

  it('strips fences and surrounding text', () => {
    const parsed = parseAnalysisReply(
      'Here is the result:\n```json\n{"score": 55, "matchedSkills": [], "missingSkills": [], "fixes": [], "summary": "Ok"}\n```',
    );
    expect(parsed.score).toBe(55);
    expect(parsed.summary).toBe('Ok');
  });

  it('falls back to raw summary with score null', () => {
    const parsed = parseAnalysisReply('Sorry, I cannot do that.');
    expect(parsed.score).toBeNull();
    expect(parsed.summary).toContain('Sorry');
  });
});
