import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * DrinkBring brand mark , the real round DrinkBring badge logo
 * (public/brand/drinkbring-logo.png) next to the "DrinkBring Control" wordmark.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <Image
        src="/brand/drinkbring-logo.png"
        alt="DrinkBring"
        width={28}
        height={28}
        priority
        className="size-7 shrink-0 rounded-full"
      />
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
