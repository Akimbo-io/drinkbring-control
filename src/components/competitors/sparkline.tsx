"use client";

/**
 * "Тренд 7 дни" mini chart — HONEST by construction.
 *
 * The data layer only exposes a trend7d AGGREGATE (from / delta / pct), not a
 * per-day price series, so a faithful 7-bar sparkline would mean inventing five
 * samples we never measured. Instead this renders exactly the two real points we
 * have: the market-lowest 7 days ago (`from`) and now (`from + delta`), as a
 * two-bar before/after with the later bar tinted by direction (up = oxblood,
 * down = success). When there is no history at all, we fall back to the existing
 * text trend line the caller passes as `fallback`.
 */
import type { PriceTrend } from "@/lib/competitors";

export function Sparkline({
  trend,
  fallback,
}: {
  trend: PriceTrend;
  fallback?: React.ReactNode;
}) {
  if (!trend) return <>{fallback ?? <span className="text-cream-faint">·</span>}</>;

  const now = trend.from + trend.delta;
  const up = trend.delta > 0.0001;
  const down = trend.delta < -0.0001;
  // Scale the two real points into a 22px-tall pair of bars. The smaller value
  // gets a visible floor (8px) so a flat trend still reads as two equal bars.
  const max = Math.max(trend.from, now, 0.01);
  const barH = (v: number) => 8 + Math.round((v / max) * 14);
  const label = up
    ? `Тренд 7 дни: нагоре ${trend.pct >= 0 ? "+" : ""}${trend.pct.toFixed(1)}%`
    : down
      ? `Тренд 7 дни: надолу ${trend.pct.toFixed(1)}%`
      : "Тренд 7 дни: стабилен";

  return (
    <span
      className="inline-flex items-end gap-1 h-[22px] align-middle"
      role="img"
      aria-label={label}
      title={`${trend.from.toFixed(2)} € → ${now.toFixed(2)} € (7 дни)`}
    >
      <i
        aria-hidden
        className="w-1 rounded-[1px] bg-line-strong"
        style={{ height: `${barH(trend.from)}px` }}
      />
      <i
        aria-hidden
        className={`w-1 rounded-[1px] ${up ? "bg-oxblood" : down ? "bg-success" : "bg-line-strong"}`}
        style={{ height: `${barH(now)}px` }}
      />
    </span>
  );
}
