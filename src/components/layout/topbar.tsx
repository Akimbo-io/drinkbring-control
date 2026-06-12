"use client";

import * as React from "react";
import { MobileNav } from "./mobile-nav";
import { AccountMenu } from "./account-menu";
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
        <div className="ml-auto">
          <AccountMenu userEmail={userEmail} />
        </div>
      </div>
    </header>
  );
}
