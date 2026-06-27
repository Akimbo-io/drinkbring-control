import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * DrinkBring brand mark , the real round DrinkBring badge logo
 * (public/brand/drinkbring-logo.png) next to the "DrinkBring Control" wordmark.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Image
        src="/brand/drinkbring-logo.png"
        alt="DrinkBring"
        width={36}
        height={36}
        priority
        className="size-9 shrink-0 rounded-full shadow-[0_2px_6px_rgba(0,0,0,0.18)]"
      />
      <div className="leading-none">
        <div className="display text-[15px] font-bold tracking-[-0.03em] text-cream">
          DRINKBRING
        </div>
        <div className="mt-1 font-mono text-[9px] font-semibold uppercase tracking-[0.26em] text-brass">
          Control
        </div>
      </div>
    </div>
  );
}
