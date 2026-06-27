"use client";

import * as React from "react";
import { MobileNav } from "./mobile-nav";
import { AccountMenu } from "./account-menu";
import { CommandPalette } from "./command-palette";
import type { NavCounts } from "./nav-config";
import { cn } from "@/lib/cn";

export function Topbar({
  userEmail,
  counts,
  liveMode = false,
}: {
  userEmail?: string | null;
  /** Live approval-queue counts, forwarded to the mobile drawer badges. */
  counts?: NavCounts;
  /** Master test/live state (app_settings.live_mode), shown as a status pill. */
  liveMode?: boolean;
}) {
  return (
    <header
      className={cn(
        "sticky top-0 z-30 h-16 shrink-0",
        "bg-surface/70 backdrop-blur-lg border-b border-line",
      )}
    >
      <div className="h-full px-4 sm:px-6 flex items-center gap-3">
        <MobileNav counts={counts} />
        <CommandPalette />
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span
            className={cn(
              "hidden sm:inline-flex items-center gap-2 rounded-md border px-3 py-1.5",
              "font-mono text-[11px] font-semibold uppercase tracking-[0.08em]",
              liveMode
                ? "border-success/40 bg-success/10 text-success"
                : "border-brass/40 bg-brass/10 text-brass",
            )}
          >
            <span className="size-[7px] rounded-full bg-current" aria-hidden />
            {liveMode ? "На живо" : "Тренировка"}
          </span>
          <AccountMenu userEmail={userEmail} />
        </div>
      </div>
    </header>
  );
}
