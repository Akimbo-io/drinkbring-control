"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Icons } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { navSections, type NavCounts } from "./nav-config";
import { useLocale } from "./locale-provider";
import { BrandMark } from "./brand-mark";
import { ModeChip } from "./mode-chip";
import { CreditsBadge } from "@/components/credits/credits-badge";
import { ActiveJobsPanel } from "@/components/jobs/active-jobs-panel";
import { cn } from "@/lib/cn";

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

function waitingLabel(count: number) {
  return count === 1 ? "1 чакащ" : `${count.toLocaleString("bg-BG")} чакащи`;
}

export function MobileNav({
  counts,
  liveMode = false,
  canToggleMode = false,
}: {
  /** Live approval-queue counts; items with a countKey show them as badges. */
  counts?: NavCounts;
  /** Master test/live state (app_settings.live_mode), shown in the Режим chip. */
  liveMode?: boolean;
  /** True for active owners, makes the Режим chip a real one-click switch. */
  canToggleMode?: boolean;
}) {
  const pathname = usePathname();
  const { t } = useLocale();
  const [open, setOpen] = React.useState(false);

  // Close the sheet on navigation — render-time "derived state" pattern;
  // the effect version trips react-hooks/set-state-in-effect.
  const [prevPath, setPrevPath] = React.useState(pathname);
  if (prevPath !== pathname) {
    setPrevPath(pathname);
    if (open) setOpen(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
          <Icons.menu />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40" />
        <Dialog.Content
          className={cn(
            "fixed left-0 top-0 bottom-0 z-50 w-72 bg-ink-2 border-r border-line",
            "flex flex-col",
          )}
        >
          <Dialog.Title className="sr-only">Navigation</Dialog.Title>
          <div className="h-16 flex items-center justify-between px-5 border-b border-line">
            <BrandMark />
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close menu">
                <Icons.x />
              </Button>
            </Dialog.Close>
          </div>
          <div className="px-3 pt-4">
            <ModeChip liveMode={liveMode} canToggle={canToggleMode} />
          </div>
          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
            {navSections.map((section) => (
              <div key={section.labelKey}>
                <div className="px-2 mb-2 text-[10px] uppercase tracking-[0.18em] text-cream-faint">
                  {t(section.labelKey)}
                </div>
                <ul className="space-y-0.5">
                  {section.items.map((item) => {
                    const Icon = Icons[item.icon];
                    const active = isActive(pathname, item.href);
                    const count =
                      item.countKey && counts ? counts[item.countKey] : undefined;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          aria-label={
                            count != null && count > 0
                              ? `${t(item.labelKey)}, ${waitingLabel(count)}`
                              : undefined
                          }
                          className={cn(
                            "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm",
                            active
                              ? "bg-surface-2 text-cream"
                              : "text-cream-muted hover:bg-surface/60 hover:text-cream",
                          )}
                        >
                          <Icon className={cn("size-4", active ? "text-brass" : "text-cream-faint")} />
                          <span className="flex-1">{t(item.labelKey)}</span>
                          {count != null ? (
                            count > 0 ? (
                              <span
                                aria-hidden
                                className={cn(
                                  "min-w-5 rounded-full px-1.5 py-0.5 text-center",
                                  "text-[10px] font-medium tabular-nums",
                                  "bg-brass/15 text-brass ring-1 ring-brass/30",
                                )}
                              >
                                {count.toLocaleString("bg-BG")}
                              </span>
                            ) : null
                          ) : item.badge ? (
                            <span className="text-[10px] uppercase tracking-wider text-brass">
                              {item.badge}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="border-t border-line p-4 space-y-3">
            <ActiveJobsPanel />
            <CreditsBadge />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
