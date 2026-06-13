import * as React from "react";
import { cn } from "@/lib/cn";

export function Card({
  className,
  varnish = true,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { varnish?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-lg",
        varnish ? "card-varnish" : "bg-surface border border-line",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 px-6 pt-6 pb-4",
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        "display text-lg font-medium text-cream tracking-tight",
        className,
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn("text-sm text-cream-faint mt-1 leading-relaxed", className)}
      {...props}
    />
  );
}

export function CardContent({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-6 pb-6", className)} {...props} />;
}

export function CardFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 px-6 py-4 border-t border-line",
        "sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
      {...props}
    />
  );
}
