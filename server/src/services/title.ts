// Conversation titles are derived locally from the first user message.
// Burning a provider call on a title would waste the tight free-tier quota.
export function deriveTitle(firstMessage: string): string {
  const cleaned = firstMessage.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New chat';
  if (cleaned.length <= 48) return cleaned;
  return `${cleaned.slice(0, 47).trimEnd()}…`;
}
