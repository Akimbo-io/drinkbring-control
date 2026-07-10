"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { navSections, type NavCounts } from "./nav-config";
import { useLocale } from "./locale-provider";
import { BrandMark } from "./brand-mark";
import { ModeChip } from "./mode-chip";
import { CreditsBadge } from "@/components/credits/credits-badge";
import { ActiveJobsPanel } from "@/components/jobs/active-jobs-panel";

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

function waitingLabel(count: number) {
  return count === 1 ? "1 чакащ" : `${count.toLocaleString("bg-BG")} чакащи`;
}

export function Sidebar({
  className,
  counts,
  liveMode = false,
  canToggleMode = false,
}: {
  className?: string;
  /** Live approval-queue counts; items with a countKey show them as badges. */
  counts?: NavCounts;
  /** Master test/live state (app_settings.live_mode), shown in the Режим chip. */
  liveMode?: boolean;
  /** True for active owners — makes the Режим chip a real one-click switch. */
  canToggleMode?: boolean;
}) {
  const pathname = usePathname();
  const { t } = useLocale();

  return (
    <aside
      className={cn(
        "hidden lg:flex flex-col w-64 shrink-0 border-r border-line bg-surface",
        "sticky top-0 h-screen",
        className,
      )}
    >
      <div className="px-5 h-16 flex items-center border-b border-line">
        <Link href="/" className="flex items-center" aria-label="DrinkBring Control home">
          <BrandMark />
        </Link>
      </div>

      {/* Режим — the master test/live switch. One click for owners; workers
          get the read-only chip linking to the mode card in Настройки. */}
      <div className="px-3 pt-4">
        <ModeChip liveMode={liveMode} canToggle={canToggleMode} />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {navSections.map((section) => (
          <div key={section.labelKey}>
            <div className="px-2 mb-2 font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-cream-faint">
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
                        "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm",
                        "transition-colors duration-150 cursor-pointer",
                        active
                          ? "bg-cream font-semibold text-white"
                          : "text-cream-muted hover:bg-surface-2 hover:text-cream",
                      )}
                    >
                      <Icon
                        className={cn(
                          "size-4 shrink-0 transition-colors",
                          active ? "text-white" : "text-cream-faint group-hover:text-cream",
                        )}
                      />
                      <span className="flex-1">{t(item.labelKey)}</span>
                      {count != null ? (
                        count > 0 ? (
                          <span
                            aria-hidden
                            className={cn(
                              "min-w-5 rounded-md px-1.5 py-0.5 text-center",
                              "font-mono text-[10.5px] font-semibold tabular-nums",
                              active
                                ? "bg-white/16 text-white"
                                : "bg-brass/10 text-brass",
                            )}
                          >
                            {count.toLocaleString("bg-BG")}
                          </span>
                        ) : null
                      ) : item.badge ? (
                        <span
                          className={cn(
                            "font-mono text-[9px] font-semibold uppercase tracking-wider",
                            active ? "text-white/80" : "text-brass",
                          )}
                        >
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
    </aside>
  );
}
