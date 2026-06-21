import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * Skeleton — one loading placeholder atom. A div with the shared `.skeleton`
 * shimmer (defined in globals.css, reusing the @keyframes shimmer) plus a
 * rounded corner. Size it with `className` (h-*, w-*, rounded-*, etc.).
 *
 * Always aria-hidden: wrap a group in role="status" so screen readers hear a
 * single "loading" message instead of every box.
 */
export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden className={cn("skeleton rounded-md", className)} {...props} />
  );
}
