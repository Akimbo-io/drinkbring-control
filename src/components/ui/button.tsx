"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

const buttonVariants = cva(
  cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium",
    "transition-colors duration-200 ease-out",
    "disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
    "[&_svg]:size-4 [&_svg]:shrink-0",
  ),
  {
    variants: {
      variant: {
        primary: cn(
          "bg-brass text-white shadow-[0_1px_0_hsl(220_60%_22%/0.3),inset_0_1px_0_hsl(0_0%_100%/0.15)]",
          "hover:bg-brass-strong",
        ),
        secondary: cn(
          "bg-surface text-cream border border-line",
          "hover:bg-surface-2 hover:border-line-strong",
        ),
        ghost: "text-cream-muted hover:text-cream hover:bg-surface-2",
        danger: "bg-oxblood text-white hover:bg-oxblood-strong",
        outline:
          "border border-brass/40 text-brass hover:bg-brass/10 hover:border-brass",
        link: "text-brass underline-offset-4 hover:underline",
      },
      size: {
        // Touch-first heights: 40px below lg (phones/tablets), compact on desktop.
        sm: "h-10 px-3 text-xs lg:h-8",
        md: "h-10 px-4",
        lg: "h-12 px-6 text-base",
        icon: "size-10 lg:size-9",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
