import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";

type Trend = { value: string; direction: "up" | "down" | "flat" };
type Accent = "brass" | "success" | "warning" | "oxblood";
type Variant = "default" | "primary";

export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  trend,
  accent = "brass",
  variant = "default",
  href,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  trend?: Trend;
  accent?: Accent;
  variant?: Variant;
  /** When set, the whole tile becomes a link to this route. */
  href?: string;
  className?: string;
}) {
  const accentBg: Record<Accent, string> = {
    brass: "bg-brass/10 text-brass border-brass/30",
    success: "bg-success/10 text-success border-success/30",
    warning: "bg-warning/10 text-warning border-warning/30",
    oxblood: "bg-oxblood/15 text-oxblood-strong border-oxblood/40",
  };

  const Arrow =
    trend?.direction === "up"
      ? Icons.trendUp
      : trend?.direction === "down"
        ? Icons.trendDown
        : Icons.arrowRight;
  const trendColor =
    trend?.direction === "up"
      ? "text-success"
      : trend?.direction === "down"
        ? "text-danger"
        : "text-cream-faint";

  const isPrimary = variant === "primary";

  const tileClassName = cn(
    "card-varnish rounded-lg p-5",
    isPrimary &&
      "ring-1 ring-brass/25 shadow-[0_0_0_1px_hsl(38_72%_60%/0.06)]",
    href &&
      "block transition-colors hover:bg-surface-2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60",
    className,
  );

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div
          className={cn(
            "text-[11px] uppercase tracking-[0.16em]",
            isPrimary ? "text-brass" : "text-cream-faint",
          )}
        >
          {label}
        </div>
        {Icon ? (
          <div
            className={cn(
              "rounded-md border p-1.5",
              accentBg[accent],
            )}
          >
            <Icon className="size-3.5" />
          </div>
        ) : null}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <div
          className={cn(
            "display text-cream tabular-nums leading-none",
            isPrimary ? "text-[40px]" : "text-3xl",
          )}
        >
          {value}
        </div>
        {trend ? (
          <div
            className={cn(
              "flex items-center gap-0.5 text-xs",
              trendColor,
            )}
          >
            <Arrow className="size-3" />
            <span className="tabular-nums">{trend.value}</span>
          </div>
        ) : null}
      </div>
      {hint ? (
        <div className="mt-1.5 text-xs text-cream-faint">{hint}</div>
      ) : null}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={tileClassName}>
        {body}
      </Link>
    );
  }
  return <div className={tileClassName}>{body}</div>;
}
