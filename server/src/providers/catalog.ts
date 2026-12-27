import { config } from '../config.js';

// The model catalog is the single source of truth for what can be picked,
// what it costs (labelled ₹ estimate of equivalent paid cost), and how much
// history each model can be sent. Free-tier limits differ wildly per
// provider, so contextBudget is per entry (Groq's 8K TPM cap means history
// sent there must stay near 5K tokens).

export type ProviderName = 'gemini' | 'groq' | 'openrouter' | 'mock';
export type Tier = 'fast' | 'strong';

export interface CatalogEntry {
  id: string;
  provider: ProviderName | 'auto';
  modelId: string;
  label: string;
  tier: Tier | 'auto';
  priceInrPer1M: { input: number; output: number };
  contextBudget: number;
  rationed?: boolean;
}

export function providerConfigured(provider: ProviderName): boolean {
  switch (provider) {
    case 'gemini':
      return Boolean(config.geminiApiKey());
    case 'groq':
      return Boolean(config.groqApiKey());
    case 'openrouter':
      return Boolean(config.openrouterApiKey());
    case 'mock':
      return isDemoMode();
  }
}

export function configuredProviders(): Record<'gemini' | 'groq' | 'openrouter', boolean> {
  return {
    gemini: Boolean(config.geminiApiKey()),
    groq: Boolean(config.groqApiKey()),
    openrouter: Boolean(config.openrouterApiKey()),
  };
}

// Demo mode = no provider keys at all. The mock provider then stands in so
// the whole app stays usable and testable with zero keys.
export function isDemoMode(): boolean {
  const p = configuredProviders();
  return !p.gemini && !p.groq && !p.openrouter;
}

const AUTO_ENTRY: CatalogEntry = {
  id: 'auto',
  provider: 'auto',
  modelId: 'auto',
  label: 'Auto (smart routing)',
  tier: 'auto',
  priceInrPer1M: { input: 0, output: 0 },
  contextBudget: 100_000,
};

// Built fresh on each call because model ids are env-overridable and the
// mock entry only exists in demo mode.
export function getCatalog(): CatalogEntry[] {
  const entries: CatalogEntry[] = [
    AUTO_ENTRY,
    {
      id: 'gemini-flash-lite',
      provider: 'gemini',
      modelId: config.geminiModelFast(),
      label: 'Gemini Flash Lite',
      tier: 'fast',
      priceInrPer1M: { input: 9.5, output: 38 },
      contextBudget: 100_000,
    },
    {
      id: 'gemini-helium',
      provider: 'gemini',
      modelId: config.geminiModelStrong(),
      label: 'Gemini Helium',
      tier: 'strong',
      // ~20 requests/day on the free tier: explicit choice only, auto
      // routing never spends it.
      rationed: true,
      priceInrPer1M: { input: 120, output: 480 },
      contextBudget: 100_000,
    },
    {
      id: 'groq-oss-120b',
      provider: 'groq',
      modelId: 'openai/gpt-oss-120b',
      label: 'GPT-OSS 120B (Groq)',
      tier: 'strong',
      priceInrPer1M: { input: 14, output: 57 },
      contextBudget: 5_000,
    },
    {
      id: 'groq-oss-20b',
      provider: 'groq',
      modelId: 'openai/gpt-oss-20b',
      label: 'GPT-OSS 20B (Groq)',
      tier: 'fast',
      priceInrPer1M: { input: 7, output: 28 },
      contextBudget: 5_000,
    },
    {
      id: 'openrouter-free',
      provider: 'openrouter',
      modelId: 'openrouter/free',
      label: 'OpenRouter Free',
      tier: 'fast',
      priceInrPer1M: { input: 0, output: 0 },
      contextBudget: 16_000,
    },
  ];
  if (isDemoMode()) {
    entries.push({
      id: 'mock-demo',
      provider: 'mock',
      modelId: 'mock-demo',
      label: 'Demo model (no API key)',
      tier: 'fast',
      priceInrPer1M: { input: 0, output: 0 },
      contextBudget: 100_000,
    });
  }
  return entries;
}

// Every id a client may legitimately send, including mock-demo even when it
// is not currently listed (it then falls back like any unavailable model).
export const KNOWN_MODEL_IDS = [
  'auto',
  'gemini-flash-lite',
  'gemini-helium',
  'groq-oss-120b',
  'groq-oss-20b',
  'openrouter-free',
  'mock-demo',
] as const;

export function findEntry(id: string): CatalogEntry | undefined {
  return getCatalog().find((e) => e.id === id);
}

export function isEntryAvailable(entry: CatalogEntry): boolean {
  if (entry.provider === 'auto') return true; // auto resolves to something available
  return providerConfigured(entry.provider);
}
