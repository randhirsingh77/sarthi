import { config } from '../config.js';
import {
  ProviderError,
  providerHttpError,
  readSseData,
  wrapFetchError,
  type ProviderAdapter,
  type ProviderEvent,
  type StreamRequest,
} from './types.js';

// Groq and OpenRouter both speak the OpenAI chat-completions shape, so one
// adapter serves both. Differences that matter:
//  - Groq: ask for stream_options.include_usage to get token counts.
//  - OpenRouter: errors can arrive INSIDE the stream as a chunk containing
//    `error`, so every chunk is checked. Only the free router model is ever
//    used — never a paid model in any fallback list.

interface OpenAiChunk {
  choices?: Array<{ delta?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: number | string };
}

function createOpenAiCompatibleProvider(opts: {
  provider: 'groq' | 'openrouter';
  baseUrl: string;
  apiKey: () => string;
  includeUsageOption: boolean;
}): ProviderAdapter {
  return {
    provider: opts.provider,
    async *stream(req: StreamRequest): AsyncGenerator<ProviderEvent> {
      const apiKey = opts.apiKey();
      if (!apiKey) {
        throw new ProviderError(opts.provider, `${opts.provider} API key is not configured`, {
          retryable: true,
        });
      }

      const body: Record<string, unknown> = {
        model: req.entry.modelId,
        messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
        stream: true,
        temperature: req.temperature ?? 0.7,
      };
      if (opts.includeUsageOption) {
        body.stream_options = { include_usage: true };
      }

      let res: Response;
      try {
        res = await fetch(`${opts.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          signal: req.signal,
        });
      } catch (err) {
        wrapFetchError(opts.provider, err);
      }
      if (!res!.ok || !res!.body) {
        throw await providerHttpError(opts.provider, res!);
      }

      let usage: { promptTokens: number; completionTokens: number } | null = null;
      try {
        for await (const data of readSseData(res!.body)) {
          if (!data || data === '[DONE]') continue;
          let chunk: OpenAiChunk;
          try {
            chunk = JSON.parse(data) as OpenAiChunk;
          } catch {
            continue;
          }
          // OpenRouter in-stream errors: surface them so fallback (before
          // first token) or the error event (mid-stream) can happen.
          if (chunk.error) {
            const code = typeof chunk.error.code === 'number' ? chunk.error.code : undefined;
            throw new ProviderError(
              opts.provider,
              chunk.error.message ?? `${opts.provider} stream error`,
              { status: code, retryable: true },
            );
          }
          const text = chunk.choices?.[0]?.delta?.content;
          if (text) yield { type: 'token', text };
          if (chunk.usage) {
            usage = {
              promptTokens: chunk.usage.prompt_tokens ?? 0,
              completionTokens: chunk.usage.completion_tokens ?? 0,
            };
          }
        }
      } catch (err) {
        wrapFetchError(opts.provider, err);
      }
      if (usage) yield { type: 'usage', ...usage };
    },
  };
}

export const groqProvider = createOpenAiCompatibleProvider({
  provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  apiKey: () => config.groqApiKey(),
  includeUsageOption: true,
});

export const openrouterProvider = createOpenAiCompatibleProvider({
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: () => config.openrouterApiKey(),
  includeUsageOption: false,
});
