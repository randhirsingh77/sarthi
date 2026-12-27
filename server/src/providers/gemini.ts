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

// Gemini streaming: POST .../models/{model}:streamGenerateContent?alt=sse
// The key goes in the x-goog-api-key header, never in the URL (URLs get
// logged). SSE `data:` lines carry JSON chunks; there is no [DONE] sentinel,
// and usage arrives in the final chunk's usageMetadata.

interface GeminiChunk {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string; status?: string };
}

export const geminiProvider: ProviderAdapter = {
  provider: 'gemini',
  async *stream(req: StreamRequest): AsyncGenerator<ProviderEvent> {
    const apiKey = config.geminiApiKey();
    if (!apiKey) {
      throw new ProviderError('gemini', 'Gemini API key is not configured', { retryable: true });
    }

    const system = req.messages.find((m) => m.role === 'system');
    const contents = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const body: Record<string, unknown> = {
      contents,
      generationConfig: { temperature: req.temperature ?? 0.7 },
    };
    if (system) body.systemInstruction = { parts: [{ text: system.content }] };

    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/` +
      `${encodeURIComponent(req.entry.modelId)}:streamGenerateContent?alt=sse`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: req.signal,
      });
    } catch (err) {
      wrapFetchError('gemini', err);
    }
    if (!res!.ok || !res!.body) {
      throw await providerHttpError('gemini', res!);
    }

    let usage: { promptTokens: number; completionTokens: number } | null = null;
    try {
      for await (const data of readSseData(res!.body)) {
        if (!data) continue;
        let chunk: GeminiChunk;
        try {
          chunk = JSON.parse(data) as GeminiChunk;
        } catch {
          continue; // Skip a malformed line rather than killing the stream.
        }
        if (chunk.error) {
          throw new ProviderError('gemini', chunk.error.message ?? 'Gemini stream error', {
            retryable: true,
          });
        }
        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.text) yield { type: 'token', text: part.text };
        }
        if (chunk.usageMetadata) {
          usage = {
            promptTokens: chunk.usageMetadata.promptTokenCount ?? 0,
            completionTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
          };
        }
      }
    } catch (err) {
      wrapFetchError('gemini', err);
    }
    if (usage) yield { type: 'usage', ...usage };
  },
};
