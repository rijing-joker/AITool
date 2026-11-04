import { copy } from "../../../lib/copy";
import { formatCompactNumber, formatUsdCurrency } from "../../../lib/format";
import { speedTierCopyKey } from "../../../lib/model-breakdown";
import { useCurrency } from "../../../hooks/useCurrency";

export function ModelUsageDetails({ model }) {
  const { currency, rate } = useCurrency();
  return <div className="space-y-1 py-2 text-xs text-oai-gray-600 dark:text-oai-gray-400">
    <p>{copy("usage.requests", { count: formatCompactNumber(Number(model.requests) || 0) })}</p>
    {model.unpriced ? <p>{copy("dashboard.cost_breakdown.unpriced")}</p> : null}
    {(model.speedTiers || []).map(tier => <p key={tier.tier}>
      {copy("usage.speed.detail", { tier: copy(speedTierCopyKey(tier.tier)), tokens: formatCompactNumber(tier.tokens), requests: tier.requests == null ? copy("shared.placeholder.short") : formatCompactNumber(tier.requests), cost: formatUsdCurrency(tier.cost, { currency, rate }) })}
    </p>)}
  </div>;
}
