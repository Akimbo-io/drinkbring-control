"use client";

import * as React from "react";
import { Icons } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocaleToggle } from "./locale-toggle";
import { MobileNav } from "./mobile-nav";
import { cn } from "@/lib/cn";

export function Topbar({ userEmail }: { userEmail?: string | null }) {
  return (
    <header
      className={cn(
        "sticky top-0 z-30 h-16 shrink-0",
        "bg-ink/80 backdrop-blur-lg border-b border-line",
      )}
    >
      <div className="h-full px-4 sm:px-6 flex items-center gap-3">
        <MobileNav />
        <div className="flex-1 max-w-md relative">
          <Icons.search
            aria-hidden
            className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-cream-faint pointer-events-none"
          />
          <Input
            placeholder="Търси продукт, конкурент, имейл"
            className="pl-9 h-9 bg-ink-2 border-line"
          />
          <kbd className="hidden sm:inline-flex absolute right-2 top-1/2 -translate-y-1/2 h-6 items-center gap-0.5 rounded border border-line bg-surface px-1.5 text-[10px] text-cream-faint mono-num">
            ⌘K
          </kbd>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <LocaleToggle />
          <Button variant="ghost" size="icon" aria-label="Notifications" className="relative">
            <Icons.bell />
            <span
              aria-hidden
              className="absolute top-2 right-2 size-1.5 rounded-full bg-brass"
            />
          </Button>
          <div className="hidden sm:flex items-center gap-3 pl-3 border-l border-line">
            <div className="size-8 rounded-full bg-gradient-to-br from-brass to-brass-strong grid place-items-center text-ink text-xs font-semibold">
              {userEmail?.slice(0, 1).toUpperCase() ?? "F"}
            </div>
            <div className="leading-tight">
              <div className="text-sm text-cream">{userEmail ?? "Frina"}</div>
              <div className="text-[10px] uppercase tracking-wider text-brass">Owner</div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
