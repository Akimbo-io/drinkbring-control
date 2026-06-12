/**
 * Single vocabulary for simulation-vs-live state across the app:
 * "тренировка" (amber) vs "на живо" (green).
 * Server-component-safe — no hooks, no event handlers.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";

/** Small inline badge for headers and row labels. */
export function ModeBadge({ live }: { live: boolean }) {
  return (
    <Badge tone={live ? "success" : "warning"}>
      {live ? "на живо" : "тренировка"}
    </Badge>
  );
}

/** Full-width notice box for approval modals and queues. */
export function ModeBanner({
  live,
  className,
}: {
  live: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-full items-start gap-2 rounded-md border p-3 text-xs text-cream-muted",
        live
          ? "border-success/30 bg-success/5"
          : "border-warning/30 bg-warning/5",
        className,
      )}
    >
      <Icons.shield
        className={cn(
          "mt-0.5 size-3.5 shrink-0",
          live ? "text-success" : "text-warning",
        )}
      />
      {live ? (
        <span>
          <span className="font-medium text-success">Режим на живо:</span>{" "}
          одобрените промени се прилагат веднага в магазина drinkbring.com.
        </span>
      ) : (
        <span>
          <span className="font-medium text-warning">Тренировъчен режим:</span>{" "}
          одобренията тук НЕ променят магазина. Всичко се записва в дневника
          като проба. Истинското качване се включва от Настройки.
        </span>
      )}
    </div>
  );
}
