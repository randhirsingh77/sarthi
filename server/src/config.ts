// Central env access. Values are read lazily (functions, not a snapshot taken
// at import time) so tests and deploys can change env without module reloads,
// and so the server boots fine with zero env set (demo mode).

function env(name: string): string {
  return (process.env[name] ?? '').trim();
}

function envInt(name: string, fallback: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: (): number => envInt('PORT', 5000),
  clientOrigin: (): string => env('CLIENT_ORIGIN') || 'http://localhost:5173',
  mongodbUri: (): string => env('MONGODB_URI'),
  // Dev fallbacks keep zero-env demo mode working; production must set real
  // secrets (index.ts logs a warning when these fallbacks are in use).
  jwtSecret: (): string => env('JWT_SECRET') || 'sarthi-dev-only-jwt-secret-change-me',
  jwtRefreshSecret: (): string =>
    env('JWT_REFRESH_SECRET') || 'sarthi-dev-only-refresh-secret-change-me',
  usingDevSecrets: (): boolean => !env('JWT_SECRET') || !env('JWT_REFRESH_SECRET'),
  geminiApiKey: (): string => env('GEMINI_API_KEY'),
  groqApiKey: (): string => env('GROQ_API_KEY'),
  openrouterApiKey: (): string => env('OPENROUTER_API_KEY'),
  geminiModelFast: (): string => env('GEMINI_MODEL_FAST') || 'gemini-3.5-flash-lite',
  geminiModelStrong: (): string => env('GEMINI_MODEL_STRONG') || 'gemini-helium',
  // 0 means unlimited. Defaults exist because the combined free-tier ceiling
  // is only ~670 requests/day for the whole app, so one user must not be
  // able to drain it.
  dailyTokenBudget: (): number => envInt('DAILY_TOKEN_BUDGET', 200_000),
  dailyRequestBudget: (): number => envInt('DAILY_REQUEST_BUDGET', 100),
  isProduction: (): boolean => env('NODE_ENV') === 'production',
  // Provider stream timeouts (providers/index.ts). A provider that accepts
  // the connection but never sends a first token would otherwise hang the
  // chat (and block fallback) forever; likewise a stream that stalls
  // mid-answer. 0 disables that timeout.
  providerFirstTokenTimeoutMs: (): number => envInt('PROVIDER_FIRST_TOKEN_TIMEOUT_MS', 30_000),
  providerIdleTimeoutMs: (): number => envInt('PROVIDER_IDLE_TIMEOUT_MS', 60_000),
  // Auth rate limits (middleware/rateLimit.ts). Window shared by all auth
  // limiters; a max of 0 disables that limiter.
  authRateLimitWindowMs: (): number => envInt('AUTH_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  authRegisterRateLimitMax: (): number => envInt('AUTH_REGISTER_RATE_LIMIT_MAX', 30),
  // Failed logins per IP+email; successful logins are refunded.
  authLoginRateLimitMax: (): number => envInt('AUTH_LOGIN_RATE_LIMIT_MAX', 10),
  // Failed logins per IP across all emails (credential-stuffing guard).
  authLoginIpRateLimitMax: (): number => envInt('AUTH_LOGIN_IP_RATE_LIMIT_MAX', 50),
  authRefreshRateLimitMax: (): number => envInt('AUTH_REFRESH_RATE_LIMIT_MAX', 120),
  // Express 'trust proxy': how many proxy hops to trust for req.ip (which
  // the rate limiters key on). Production runs behind one proxy hop on
  // Render, so default to 1 there; locally there is no proxy, and trusting
  // X-Forwarded-For would let anyone spoof their IP. TRUST_PROXY overrides
  // with a hop count (0 = trust none).
  trustProxy: (): number => {
    const raw = env('TRUST_PROXY');
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    return env('NODE_ENV') === 'production' ? 1 : 0;
  },
};
