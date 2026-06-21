"use client";

/**
 * Compact "7д ▲2.3%" text trend, the honest fallback when there is no history
 * to draw even a two-point sparkline. Extracted from price-table so the new
 * monitor and any legacy table render the identical line.
 */
import { Icons } from "@/components/ui/icons";
import type { PriceTrend } from "@/lib/competitors";

export function TrendLine({ label, trend }: { label: string; trend: PriceTrend }) {
  if (!trend) {
    return (
      <span
        className="inline-flex items-center gap-1 text-cream-faint"
        title="Няма достатъчно история за този период"
      >
        <span className="text-[10px] uppercase tracking-wider">{label}</span>·
      </span>
    );
  }
  const up = trend.delta > 0;
  const flat = Math.abs(trend.pct) < 0.05;
  const Icon = up ? Icons.trendUp : Icons.trendDown;
  return (
    <span
      className="inline-flex items-center gap-1 tabular-nums"
      title={`Най-ниската пазарна цена: ${trend.from.toFixed(2)} € → ${(
        trend.from + trend.delta
      ).toFixed(2)} €`}
    >
      <span className="text-[10px] uppercase tracking-wider text-cream-faint">
        {label}
      </span>
      {flat ? (
        <span className="text-cream-muted">0.0%</span>
      ) : (
        <>
          <Icon className={`size-3 ${up ? "text-success" : "text-oxblood-strong"}`} />
          <span className={up ? "text-success" : "text-oxblood-strong"}>
            {up ? "+" : ""}
            {trend.pct.toFixed(1)}%
          </span>
        </>
      )}
    </span>
  );
}
