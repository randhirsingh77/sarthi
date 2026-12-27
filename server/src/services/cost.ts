import type { CatalogEntry } from '../providers/catalog.js';

// Prices in the catalog are labelled estimates of the equivalent paid cost.
// Free tiers cost ₹0 in reality, but showing the equivalent ₹ value teaches
// users what their usage would cost and makes smart routing visible.

export function estimateCostInr(
  entry: Pick<CatalogEntry, 'priceInrPer1M'>,
  promptTokens: number,
  completionTokens: number,
): number {
  const cost =
    (promptTokens / 1_000_000) * entry.priceInrPer1M.input +
    (completionTokens / 1_000_000) * entry.priceInrPer1M.output;
  // Round to 6 decimals (a tenth of a paisa) so stored values stay clean.
  return Math.round(cost * 1_000_000) / 1_000_000;
}

// Rough token estimate used for history truncation and for providers that do
// not report usage. ~4 characters per token is close enough for budgeting.
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
