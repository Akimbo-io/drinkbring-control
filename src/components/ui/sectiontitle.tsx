import * as React from "react";
import { cn } from "@/lib/cn";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        "pb-5 border-b border-line/70",
        className,
      )}
    >
      <div className="space-y-2 max-w-2xl">
        {eyebrow ? (
          <p className="text-[11px] uppercase tracking-[0.18em] text-brass">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="display text-3xl sm:text-[34px] font-medium text-cream leading-[1.1]">
          {title}
        </h1>
        {description ? (
          <p className="text-sm sm:text-[15px] text-cream-muted leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export function SectionLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2
      className={cn(
        "text-[11px] uppercase tracking-[0.16em] text-cream-faint mb-3",
        className,
      )}
    >
      {children}
    </h2>
  );
}
