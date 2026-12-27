import type { UsageToday } from '../api/client';
import { formatCount, formatInr } from '../utils/format';

interface Props {
  usage: UsageToday | null;
}

/** Today's token/request usage against the daily budget, with the
 *  equivalent cost in rupees — the whole point is that cost is visible,
 *  not a surprise. */
export default function UsageMeter({ usage }: Props) {
  if (!usage) {
    return (
      <div className="usage-meter" aria-label="Usage today">
        <div className="usage-meter-title">Usage today</div>
        <div className="usage-meter-loading">Loading…</div>
      </div>
    );
  }

  const tokenPct = usage.tokenBudget > 0 ? Math.min(100, (usage.tokens / usage.tokenBudget) * 100) : 0;
  const requestPct =
    usage.requestBudget > 0 ? Math.min(100, (usage.requests / usage.requestBudget) * 100) : 0;
  const nearLimit = tokenPct >= 85 || requestPct >= 85;

  return (
    <div className="usage-meter" aria-label="Usage today">
      <div className="usage-meter-head">
        <span className="usage-meter-title">Usage today</span>
        <span className="usage-meter-cost" title="Estimated equivalent paid cost">
          {formatInr(usage.costInr)}
        </span>
      </div>

      <div className="usage-row">
        <span>
          {formatCount(usage.tokens)} / {formatCount(usage.tokenBudget)} tokens
        </span>
      </div>
      <div className="usage-bar" role="progressbar" aria-valuenow={Math.round(tokenPct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`usage-bar-fill${nearLimit ? ' danger' : ''}`} style={{ width: `${tokenPct}%` }} />
      </div>

      <div className="usage-row">
        <span>
          {formatCount(usage.requests)} / {formatCount(usage.requestBudget)} requests
        </span>
      </div>
      <div className="usage-bar" role="progressbar" aria-valuenow={Math.round(requestPct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`usage-bar-fill${nearLimit ? ' danger' : ''}`} style={{ width: `${requestPct}%` }} />
      </div>

      {nearLimit && <div className="usage-warning">Close to today's free-tier limit.</div>}
    </div>
  );
}
