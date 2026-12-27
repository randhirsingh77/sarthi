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
};
