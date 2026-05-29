import * as React from "react";
import { cn } from "@/lib/cn";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg",
        "border border-dashed border-line bg-surface/50",
        "px-8 py-12 text-center",
        className,
      )}
    >
      {Icon ? (
        <div className="rounded-full bg-brass/10 p-3 border border-brass/30">
          <Icon className="size-5 text-brass" />
        </div>
      ) : null}
      <div className="space-y-1">
        <p className="text-cream font-medium">{title}</p>
        {description ? (
          <p className="text-sm text-cream-faint max-w-sm">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}
