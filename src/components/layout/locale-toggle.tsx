"use client";

import { useLocale } from "./locale-provider";
import { cn } from "@/lib/cn";

export function LocaleToggle() {
  const { locale, setLocale } = useLocale();
  return (
    <div className="inline-flex items-center gap-0 rounded-full border border-line bg-surface p-0.5">
      {(["bg", "en"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLocale(l)}
          aria-pressed={locale === l}
          aria-label={`Switch language to ${l === "bg" ? "Bulgarian" : "English"}`}
          className={cn(
            "px-3 py-1 text-[11px] font-medium uppercase tracking-wider rounded-full",
            "transition-colors duration-150 cursor-pointer",
            locale === l
              ? "bg-brass text-ink"
              : "text-cream-faint hover:text-cream",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
