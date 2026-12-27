// API client for the Sarthi server.
//
// Auth model: the short-lived access token lives ONLY in this module's
// memory (never localStorage, so an XSS bug cannot lift a durable token).
// The long-lived refresh token is an httpOnly cookie the browser sends
// automatically; on load and on any 401 we exchange it for a fresh
// access token via POST /auth/refresh.

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || '/api';

// ---------------------------------------------------------------------------
// Types mirroring the server contract
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export type Mode = 'exam-5' | 'exam-13' | 'simple' | 'hinglish' | 'samjhao';

export const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'exam-5', label: '5-mark', hint: 'Short exam answer' },
  { id: 'exam-13', label: '13-mark', hint: 'Detailed exam answer' },
  { id: 'simple', label: 'Simple', hint: 'Plain, easy words' },
  { id: 'hinglish', label: 'Hinglish', hint: 'Hindi + English mix' },
  { id: 'samjhao', label: 'Samjhao', hint: 'Explain like a teacher' },
];

export interface Conversation {
  id: string;
  title: string;
  model: string;
  presetId?: string | null;
  updatedAt: string;
  createdAt?: string;
  messageCount: number;
  totalCostInr: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string | null;
  provider?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  costInr?: number;
  stopped?: boolean;
  mode?: Mode | null;
  createdAt: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  provider: string;
  tier: 'fast' | 'strong';
  available: boolean;
  rationed?: boolean;
  priceInrPer1M: { input: number; output: number };
}

export interface Preset {
  id: string;
  name: string;
  description?: string;
  systemPrompt: string;
  model?: string | null;
  builtIn: boolean;
}

export interface UsageToday {
  date: string;
  tokens: number;
  requests: number;
  costInr: number;
  tokenBudget: number;
  requestBudget: number;
}

export interface Analysis {
  id: string;
  role?: string | null;
  score: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  fixes: string[];
  summary: string;
  model?: string | null;
  costInr?: number;
  createdAt: string;
}

export interface Health {
  ok: boolean;
  demoMode: boolean;
  providers: { gemini: boolean; groq: boolean; openrouter: boolean };
}

export interface StreamMeta {
  provider: string;
  model: string;
  modelLabel: string;
  routed: boolean;
  conversationId: string;
  title: string;
}

export interface StreamDone {
  message: Message;
  usage: { tokensToday: number; requestsToday: number; costInrToday: number };
}

export interface StreamHandlers {
  onMeta?: (meta: StreamMeta) => void;
  onToken?: (text: string) => void;
  onDone?: (done: StreamDone) => void;
  onError?: (error: { code: string; message: string }) => void;
}

// ---------------------------------------------------------------------------
// Errors + token state
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** AuthContext registers here so a dead session flips the UI to /login. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function parseError(res: Response): Promise<ApiError> {
  let code = 'request_failed';
  let message = `Request failed (${res.status}). Please try again.`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body.error?.code) code = body.error.code;
    if (body.error?.message) message = body.error.message;
  } catch {
    // Non-JSON error body (proxy down, etc.) — keep the generic message.
  }
  return new ApiError(res.status, code, message);
}

// ---------------------------------------------------------------------------
// Session refresh (deduplicated: React StrictMode double-effects and a burst
// of parallel 401s must not each rotate the refresh token)
// ---------------------------------------------------------------------------

let refreshInFlight: Promise<AuthResponse | null> | null = null;

export function refreshSession(): Promise<AuthResponse | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) {
          accessToken = null;
          return null;
        }
        const data = (await res.json()) as AuthResponse;
        accessToken = data.accessToken;
        return data;
      } catch {
        // Network failure: treat as "no session" rather than crashing boot.
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

// ---------------------------------------------------------------------------
// JSON request wrapper with one refresh-and-retry on 401
// ---------------------------------------------------------------------------

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

async function rawFetch(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
}

const NO_RETRY_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let res = await rawFetch(path, options);

  if (res.status === 401 && !NO_RETRY_PATHS.includes(path)) {
    // Access token likely expired (15 min): refresh once and retry.
    const session = await refreshSession();
    if (session) {
      res = await rawFetch(path, options);
    }
    if (res.status === 401) {
      accessToken = null;
      onUnauthorized?.();
    }
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// SSE streaming (fetch + ReadableStream, because EventSource cannot POST
// or send an Authorization header)
// ---------------------------------------------------------------------------

function dispatchEvent(raw: string, handlers: StreamHandlers): void {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) continue; // heartbeat comment
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return;

  let data: unknown;
  try {
    data = JSON.parse(dataLines.join('\n'));
  } catch {
    return; // ignore a malformed frame rather than killing the stream
  }

  switch (event) {
    case 'meta':
      handlers.onMeta?.(data as StreamMeta);
      break;
    case 'token':
      handlers.onToken?.((data as { text: string }).text ?? '');
      break;
    case 'done':
      handlers.onDone?.(data as StreamDone);
      break;
    case 'error':
      handlers.onError?.(data as { code: string; message: string });
      break;
  }
}

/**
 * POSTs to a chat endpoint and streams SSE events to the handlers.
 * Resolves when the stream ends; rejects with ApiError for pre-stream
 * failures (e.g. 429 budget_exceeded, which the server sends as JSON
 * before SSE starts) and with an AbortError when `signal` fires (Stop).
 */
export async function streamChat(
  path: string,
  body: unknown,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let res = await rawFetch(path, { method: 'POST', body, signal });

  if (res.status === 401) {
    const session = await refreshSession();
    if (session) res = await rawFetch(path, { method: 'POST', body, signal });
    if (res.status === 401) {
      accessToken = null;
      onUnauthorized?.();
    }
  }

  if (!res.ok) throw await parseError(res);
  if (!res.body) throw new ApiError(0, 'no_stream', 'The server did not return a stream.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (frame.trim()) dispatchEvent(frame, handlers);
        boundary = buffer.indexOf('\n\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatchEvent(buffer, handlers);
  } finally {
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Typed endpoint helpers
// ---------------------------------------------------------------------------

export const api = {
  health: () => request<Health>('/health'),

  register: (name: string, email: string, password: string) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body: { name, email, password } }),
  login: (email: string, password: string) =>
    request<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  me: () => request<{ user: User }>('/auth/me'),

  models: () => request<{ demoMode: boolean; models: ModelInfo[] }>('/models'),
  presets: () => request<{ presets: Preset[] }>('/presets'),
  usageToday: () => request<UsageToday>('/usage/today'),

  listConversations: (q?: string) =>
    request<{ conversations: Conversation[] }>(
      q?.trim() ? `/conversations?q=${encodeURIComponent(q.trim())}` : '/conversations',
    ),
  createConversation: (model?: string, presetId?: string) =>
    request<{ conversation: Conversation }>('/conversations', {
      method: 'POST',
      body: { ...(model ? { model } : {}), ...(presetId ? { presetId } : {}) },
    }),
  getConversation: (id: string) =>
    request<{ conversation: Conversation; messages: Message[] }>(`/conversations/${id}`),
  renameConversation: (id: string, title: string) =>
    request<{ conversation: Conversation }>(`/conversations/${id}`, {
      method: 'PATCH',
      body: { title },
    }),
  setConversationModel: (id: string, model: string) =>
    request<{ conversation: Conversation }>(`/conversations/${id}`, {
      method: 'PATCH',
      body: { model },
    }),
  deleteConversation: (id: string) =>
    request<void>(`/conversations/${id}`, { method: 'DELETE' }),

  sendMessage: (
    conversationId: string,
    content: string,
    model: string,
    mode: Mode | null,
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ) =>
    streamChat(
      `/conversations/${conversationId}/messages`,
      { content, model, ...(mode ? { mode } : {}) },
      handlers,
      signal,
    ),
  regenerate: (
    conversationId: string,
    model: string,
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ) => streamChat(`/conversations/${conversationId}/regenerate`, { model }, handlers, signal),
  transform: (
    conversationId: string,
    messageId: string,
    mode: Mode,
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ) =>
    streamChat(
      `/conversations/${conversationId}/transform`,
      { messageId, mode },
      handlers,
      signal,
    ),

  analyseResumeJd: (resumeText: string, jobDescription: string, role?: string) =>
    request<{ analysis: Analysis }>('/tools/resume-jd', {
      method: 'POST',
      body: { resumeText, jobDescription, ...(role?.trim() ? { role: role.trim() } : {}) },
    }),
  listAnalyses: () => request<{ analyses: Analysis[] }>('/tools/resume-jd'),
  deleteAnalysis: (id: string) => request<void>(`/tools/resume-jd/${id}`, { method: 'DELETE' }),
};
