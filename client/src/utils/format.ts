// Small display formatters shared across pages/components.

/** Rupee amounts are often fractions of a paisa on free tiers — show
 *  enough decimals that the number is not misleadingly ₹0.00. */
export function formatInr(value: number | undefined | null): string {
  const n = value ?? 0;
  if (n === 0) return '₹0.00';
  if (Math.abs(n) < 0.01) return `₹${n.toFixed(4)}`;
  return `₹${n.toFixed(2)}`;
}

export function formatCount(value: number | undefined | null): string {
  return (value ?? 0).toLocaleString('en-IN');
}

export function formatRelativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}
