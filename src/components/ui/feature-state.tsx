import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";

/**
 * Calm amber notice strip for modules that are still being prepared.
 * Honest "this is not live yet" state — informative, not alarming.
 * Server-component-safe (no handlers, no state).
 */
export function FeatureState({
  title,
  description,
  className,
}: {
  title: string;
  description?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-lg",
        "border border-warning/30 bg-warning/10 px-4 py-3.5",
        className,
      )}
    >
      <Icons.info className="size-4 text-warning shrink-0 mt-0.5" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-cream">{title}</p>
        {description ? (
          <p className="text-sm text-cream-muted leading-relaxed max-w-2xl">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Amber banner for a failed data load — visually distinct from the happy
 * empty state, so an error never reads as "everything is fine, just empty".
 * Server-component-safe.
 */
export function DataErrorState({ className }: { className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-3 rounded-lg",
        "border border-warning/40 bg-warning/15 px-4 py-3.5",
        className,
      )}
    >
      <Icons.flag className="size-4 text-warning shrink-0" />
      <p className="text-sm font-medium text-cream">
        Връзката с данните не работи. Опитай отново.
      </p>
    </div>
  );
}
