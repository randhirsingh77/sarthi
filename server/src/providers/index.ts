import {
  findEntry,
  getCatalog,
  isEntryAvailable,
  type CatalogEntry,
  type ProviderName,
  type Tier,
} from './catalog.js';
import { geminiProvider } from './gemini.js';
import { mockProvider } from './mock.js';
import { groqProvider, openrouterProvider } from './openaiCompatible.js';
import {
  ProviderError,
  isAbortError,
  type ChatMessage,
  type ProviderAdapter,
  type ProviderEvent,
} from './types.js';
import { classifyTier, type RouteContext } from '../services/router.js';
import { config } from '../config.js';
import { approxTokens } from '../services/cost.js';

// Selection, smart routing and fallback glue.
//
// Rules:
//  - Explicit model honoured when its provider is configured.
//  - Explicit but unconfigured -> fall back in provider order
//    gemini -> groq -> openrouter -> mock, and report the actual model.
//  - "auto" -> heuristic tier (services/router.ts), then tier preference:
//    fast:   gemini-flash-lite -> groq-oss-20b -> openrouter-free -> mock
//    strong: groq-oss-120b -> gemini-flash-lite -> openrouter-free -> mock
//    Auto never picks the rationed model.
//  - Retryable provider error BEFORE the first token -> next provider.
//    Mid-stream failure is surfaced; partial output is kept by the caller.

const PROVIDER_ORDER: ProviderName[] = ['gemini', 'groq', 'openrouter', 'mock'];
const TIER_PREFERENCE: Record<Tier, string[]> = {
  fast: ['gemini-flash-lite', 'groq-oss-20b', 'openrouter-free', 'mock-demo'],
  strong: ['groq-oss-120b', 'gemini-flash-lite', 'openrouter-free', 'mock-demo'],
};

const ADAPTERS: Record<ProviderName, ProviderAdapter> = {
  gemini: geminiProvider,
  groq: groqProvider,
  openrouter: openrouterProvider,
  mock: mockProvider,
};

export function getAdapter(provider: ProviderName): ProviderAdapter {
  return ADAPTERS[provider];
}

export interface PickResult {
  entry: CatalogEntry;
  routed: boolean; // true when the actual model differs from a plain explicit pick
  tier: Tier;
}

function availableEntries(): CatalogEntry[] {
  return getCatalog().filter((e) => e.provider !== 'auto' && isEntryAvailable(e));
}

// Best available entry for a provider: prefer the same tier, never rationed
// (fallback must not silently spend the rationed quota), then fast.
function bestForProvider(
  provider: ProviderName,
  tier: Tier,
  pool: CatalogEntry[],
): CatalogEntry | undefined {
  const candidates = pool.filter((e) => e.provider === provider && !e.rationed);
  return (
    candidates.find((e) => e.tier === tier) ??
    candidates.find((e) => e.tier === 'fast') ??
    candidates[0]
  );
}

export function pickModel(opts: {
  requested?: string | null;
  message: string;
  context?: RouteContext;
  forceTier?: Tier;
}): PickResult {
  const requested = opts.requested || 'auto';
  const tier = opts.forceTier ?? classifyTier(opts.message, opts.context ?? {});
  const pool = availableEntries();

  if (requested !== 'auto') {
    const entry = findEntry(requested);
    if (entry && entry.provider !== 'auto' && isEntryAvailable(entry)) {
      return { entry, routed: false, tier: entry.tier === 'auto' ? tier : entry.tier };
    }
    // Unconfigured (or demo-only) explicit pick: provider-order fallback.
    const wantedTier: Tier =
      entry && entry.tier !== 'auto' ? entry.tier : tier;
    for (const provider of PROVIDER_ORDER) {
      const fallback = bestForProvider(provider, wantedTier, pool);
      if (fallback) return { entry: fallback, routed: true, tier: wantedTier };
    }
  }

  for (const id of TIER_PREFERENCE[tier]) {
    const entry = pool.find((e) => e.id === id);
    if (entry) return { entry, routed: true, tier };
  }
  // Unreachable in practice: mock is available whenever nothing else is.
  const any = pool[0];
  if (!any) throw new ProviderError('none', 'No AI provider is available', { retryable: false });
  return { entry: any, routed: true, tier };
}

// Ordered attempts: the picked entry first, then one entry per remaining
// provider (provider order), so a retryable failure moves to a different
// provider instead of hammering the same quota.
export function buildFallbackChain(primary: CatalogEntry): CatalogEntry[] {
  const pool = availableEntries();
  const tier: Tier = primary.tier === 'strong' ? 'strong' : 'fast';
  const chain: CatalogEntry[] = [primary];
  for (const provider of PROVIDER_ORDER) {
    if (provider === primary.provider) continue;
    const next = bestForProvider(provider, tier, pool);
    if (next) chain.push(next);
  }
  return chain;
}

export type StreamWithFallbackEvent =
  | { type: 'meta'; entry: CatalogEntry; routed: boolean }
  | { type: 'token'; text: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number };

export interface StreamWithFallbackOptions {
  entry: CatalogEntry;
  routed: boolean;
  // Messages may depend on the entry (history is truncated to each model's
  // context budget), so a builder function is accepted.
  messages: ChatMessage[] | ((entry: CatalogEntry) => ChatMessage[]);
  signal?: AbortSignal;
  temperature?: number;
  // Injectable for unit tests with fake adapters.
  adapterFor?: (provider: ProviderName) => ProviderAdapter;
  chain?: CatalogEntry[];
  // Overrides for the config timeouts (tests use tiny values). 0 disables.
  firstTokenTimeoutMs?: number;
  idleTimeoutMs?: number;
}

function abortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

// One iterator step with a deadline. A provider can accept the connection
// and then never send anything: without this, the peek below waits forever,
// the SSE heartbeat keeps the client hanging, and fallback never triggers.
// On timeout the attempt's signal is aborted (so the underlying fetch is
// cancelled, not just abandoned) and a retryable ProviderError is thrown —
// retryable so the pre-first-token path falls back to the next provider.
// A client abort also ends the wait even if an adapter ignores its signal.
async function nextWithTimeout(
  iterator: AsyncIterator<ProviderEvent>,
  timeoutMs: number,
  provider: ProviderName,
  phase: 'first token' | 'next token',
  attemptController: AbortController,
  clientSignal?: AbortSignal,
): Promise<IteratorResult<ProviderEvent>> {
  const nextPromise = iterator.next();
  // If the race below settles first (timeout/client abort), the pending
  // step may still reject later when the abort lands; swallow that copy.
  nextPromise.catch(() => undefined);
  if (timeoutMs <= 0 && !clientSignal) return nextPromise;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onClientAbort: (() => void) | undefined;
  const guards: Array<Promise<never>> = [];
  if (timeoutMs > 0) {
    guards.push(
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          attemptController.abort();
          // Best-effort generator cleanup; never await it, a hung adapter
          // would hang the cleanup too.
          void iterator.return?.().catch(() => undefined);
          reject(
            new ProviderError(
              provider,
              `${provider} timed out waiting for ${phase} (${timeoutMs}ms)`,
              { retryable: true },
            ),
          );
        }, timeoutMs);
        timer.unref?.();
      }),
    );
  }
  if (clientSignal) {
    guards.push(
      new Promise<never>((_resolve, reject) => {
        if (clientSignal.aborted) {
          reject(abortError());
          return;
        }
        onClientAbort = () => reject(abortError());
        clientSignal.addEventListener('abort', onClientAbort, { once: true });
      }),
    );
  }
  try {
    return await Promise.race([nextPromise, ...guards]);
  } finally {
    if (timer) clearTimeout(timer);
    if (clientSignal && onClientAbort) {
      clientSignal.removeEventListener('abort', onClientAbort);
    }
  }
}

// Streams tokens, falling back to the next provider on a retryable error
// that happens before the first token. The meta event is emitted only once
// the first token (or completion) is in hand, so it always names the model
// that actually answered.
export async function* streamWithFallback(
  opts: StreamWithFallbackOptions,
): AsyncGenerator<StreamWithFallbackEvent> {
  const adapterFor = opts.adapterFor ?? getAdapter;
  const chain = opts.chain ?? buildFallbackChain(opts.entry);
  let lastError: unknown = null;

  const firstTokenTimeoutMs = opts.firstTokenTimeoutMs ?? config.providerFirstTokenTimeoutMs();
  const idleTimeoutMs = opts.idleTimeoutMs ?? config.providerIdleTimeoutMs();

  for (let attempt = 0; attempt < chain.length; attempt += 1) {
    const entry = chain[attempt]!;
    if (entry.provider === 'auto') continue;
    const messages = typeof opts.messages === 'function' ? opts.messages(entry) : opts.messages;
    const adapter = adapterFor(entry.provider);
    // Per-attempt signal: a timeout (or the client going away) cancels this
    // provider's fetch without poisoning the signal for the next attempt.
    const attemptController = new AbortController();
    const forwardAbort = () => attemptController.abort();
    if (opts.signal) {
      if (opts.signal.aborted) attemptController.abort();
      else opts.signal.addEventListener('abort', forwardAbort, { once: true });
    }
    try {
      const iterator = adapter
        .stream({
          entry,
          messages,
          signal: attemptController.signal,
          temperature: opts.temperature,
        })
        [Symbol.asyncIterator]();

      // Peek the first event: a retryable failure here means nothing was
      // shown to the user yet, so falling back is invisible and safe. The
      // first-token timeout makes a hung provider a retryable failure too.
      let first: IteratorResult<ProviderEvent>;
      try {
        first = await nextWithTimeout(
          iterator,
          firstTokenTimeoutMs,
          entry.provider,
          'first token',
          attemptController,
          opts.signal,
        );
      } catch (err) {
        if (isAbortError(err)) throw err;
        lastError = err;
        const retryable = err instanceof ProviderError && err.retryable;
        if (retryable && attempt < chain.length - 1) continue;
        throw err;
      }

      yield { type: 'meta', entry, routed: opts.routed || attempt > 0 };
      if (!first.done && first.value) yield first.value;
      // From here on, failures are mid-stream: surface them to the caller.
      // The idle timeout still applies, so a stream that stalls after some
      // tokens ends with an error instead of hanging on the heartbeat.
      for (;;) {
        const next = await nextWithTimeout(
          iterator,
          idleTimeoutMs,
          entry.provider,
          'next token',
          attemptController,
          opts.signal,
        );
        if (next.done) break;
        yield next.value;
      }
      return;
    } finally {
      if (opts.signal) opts.signal.removeEventListener('abort', forwardAbort);
    }
  }
  throw lastError ?? new ProviderError('none', 'No AI provider is available');
}

export interface CollectedResult {
  text: string;
  entry: CatalogEntry;
  routed: boolean;
  promptTokens: number;
  completionTokens: number;
}

// Non-streaming helper (resume tool): collects the full reply, estimating
// usage from character counts when the provider does not report it.
export async function collectStream(opts: StreamWithFallbackOptions): Promise<CollectedResult> {
  let text = '';
  let entry = opts.entry;
  let routed = opts.routed;
  let usage: { promptTokens: number; completionTokens: number } | null = null;
  for await (const event of streamWithFallback(opts)) {
    if (event.type === 'meta') {
      entry = event.entry;
      routed = event.routed;
    } else if (event.type === 'token') {
      text += event.text;
    } else if (event.type === 'usage') {
      usage = event;
    }
  }
  const messages = typeof opts.messages === 'function' ? opts.messages(entry) : opts.messages;
  return {
    text,
    entry,
    routed,
    promptTokens: usage?.promptTokens ?? approxTokens(messages.map((m) => m.content).join('\n')),
    completionTokens: usage?.completionTokens ?? approxTokens(text),
  };
}
