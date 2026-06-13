import * as React from "react";
import { cn } from "@/lib/cn";

export function Table({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableElement>) {
  return (
    // `relative` makes this wrapper the containing block for any absolutely
    // positioned descendant (e.g. `sr-only` column labels). Without it, an
    // sr-only span sitting at the far edge of a wide table escapes the scroll
    // box and stretches the whole page, causing phantom horizontal scroll.
    <div className="relative w-full overflow-x-auto">
      <table
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  );
}

export function THead(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      {...props}
      className={cn(
        "text-[11px] uppercase tracking-[0.12em] text-cream-faint",
        "[&_tr]:border-b [&_tr]:border-line",
        props.className,
      )}
    />
  );
}

export function TBody(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      {...props}
      className={cn(
        "[&_tr]:border-b [&_tr]:border-line/50 [&_tr:last-child]:border-0",
        props.className,
      )}
    />
  );
}

export function Tr(props: React.HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      {...props}
      className={cn(
        "transition-colors duration-150 hover:bg-surface-2/70",
        props.className,
      )}
    />
  );
}

export function Th(props: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      {...props}
      className={cn(
        "h-11 px-3 text-left align-middle font-medium",
        props.className,
      )}
    />
  );
}

export function Td(props: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      {...props}
      className={cn("px-3 py-3.5 align-middle text-cream", props.className)}
    />
  );
}
