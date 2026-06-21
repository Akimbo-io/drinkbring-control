import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

const badgeVariants = cva(
  cn(
    "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5",
    "text-[11px] font-medium uppercase tracking-wider",
    "border",
  ),
  {
    variants: {
      tone: {
        neutral: "bg-surface-2 text-cream-muted border-line",
        brass: "bg-brass/10 text-brass border-brass/30",
        success: "bg-success/10 text-success border-success/30",
        warning: "bg-warning/10 text-warning border-warning/30",
        danger: "bg-danger/10 text-danger border-danger/30",
        info: "bg-info/10 text-info border-info/30",
        oxblood: "bg-oxblood/15 text-oxblood-strong border-oxblood/40",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
