import type { CatalogEntry, ProviderName } from './catalog.js';

// One message shape for every provider; adapters translate to their wire
// format. "system" is always the first message when present.
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type ProviderEvent =
  | { type: 'token'; text: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number };

export interface StreamRequest {
  entry: CatalogEntry;
  messages: ChatMessage[];
  signal?: AbortSignal;
  temperature?: number;
}

export interface ProviderAdapter {
  provider: ProviderName;
  stream(req: StreamRequest): AsyncIterable<ProviderEvent>;
}

// Retryable errors (429, 5xx, network, in-stream provider errors) may fall
// back to the next provider — but only before the first token, because after
// that the user has already seen partial output from this provider.
export class ProviderError extends Error {
  readonly provider: string;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(provider: string, message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.status = opts.status;
    this.retryable =
      opts.retryable ?? (opts.status === 429 || (opts.status !== undefined && opts.status >= 500));
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

// Reads an SSE response body and yields the payload of each `data:` line.
// Handles lines split across network chunks and multi-line data fields.
export async function* readSseData(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
        buffer = buffer.slice(newlineIndex + 1);
        if (line.startsWith('data:')) {
          yield line.slice(5).trim();
        }
        // Blank lines and comments (": ...") carry no payload; ignore.
      }
    }
    buffer += decoder.decode();
    const last = buffer.trim();
    if (last.startsWith('data:')) yield last.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}

// Turns a non-OK provider response into a ProviderError without ever echoing
// credentials (keys travel in headers, never in URLs or bodies we log).
export async function providerHttpError(
  provider: string,
  res: Response,
): Promise<ProviderError> {
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    // Body unreadable; the status alone is enough.
  }
  const friendly =
    res.status === 429
      ? `${provider} free-tier quota is exhausted for now`
      : `${provider} request failed (${res.status})`;
  return new ProviderError(provider, detail ? `${friendly}: ${detail}` : friendly, {
    status: res.status,
  });
}

export function wrapFetchError(provider: string, err: unknown): never {
  if (isAbortError(err)) throw err;
  if (err instanceof ProviderError) throw err;
  const message = err instanceof Error ? err.message : 'network error';
  // Network failures are transient from the app's point of view, so they are
  // retryable on the next provider.
  throw new ProviderError(provider, `${provider} unreachable: ${message}`, { retryable: true });
}
