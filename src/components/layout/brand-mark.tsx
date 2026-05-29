import { cn } from "@/lib/cn";

/**
 * DrinkBring wordmark , bottle silhouette in deep navy with a warm gold cap,
 * mounted in a porcelain-paper frame. Reads on light surfaces.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <svg
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="size-7"
        aria-hidden
      >
        <defs>
          <linearGradient id="db-gold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="hsl(38 60% 70%)" />
            <stop offset="1" stopColor="hsl(36 44% 48%)" />
          </linearGradient>
          <linearGradient id="db-paper" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="hsl(220 30% 99%)" />
            <stop offset="1" stopColor="hsl(220 30% 94%)" />
          </linearGradient>
        </defs>
        {/* outer frame */}
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="7"
          fill="url(#db-paper)"
          stroke="hsl(220 24% 80%)"
        />
        {/* bottle cap */}
        <rect x="12" y="6" width="4" height="3" rx="0.5" fill="url(#db-gold)" />
        {/* bottle body */}
        <path
          d="M11 10 h6 v2 c1.5 1 2 2.5 2 4 v5 a2 2 0 0 1 -2 2 h-6 a2 2 0 0 1 -2 -2 v-5 c0 -1.5 0.5 -3 2 -4 z"
          fill="hsl(220 60% 22%)"
        />
        {/* label */}
        <rect x="10" y="15" width="8" height="5" rx="0.5" fill="hsl(220 30% 99%)" />
        <line
          x1="11"
          y1="17"
          x2="17"
          y2="17"
          stroke="url(#db-gold)"
          strokeWidth="0.6"
        />
      </svg>
      <div className="leading-none">
        <div className="display text-[16px] font-semibold tracking-tight text-cream">
          DrinkBring
        </div>
        <div className="text-[10px] uppercase tracking-[0.22em] text-brass mt-0.5">
          Control
        </div>
      </div>
    </div>
  );
}
