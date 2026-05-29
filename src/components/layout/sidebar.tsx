"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { navSections } from "./nav-config";
import { useLocale } from "./locale-provider";
import { BrandMark } from "./brand-mark";

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export function Sidebar({ className }: { className?: string }) {
  const pathname = usePathname();
  const { t } = useLocale();

  return (
    <aside
      className={cn(
        "hidden lg:flex flex-col w-64 shrink-0 border-r border-line",
        "bg-ink-2/60 backdrop-blur",
        className,
      )}
    >
      <div className="px-5 h-16 flex items-center border-b border-line">
        <Link href="/" className="flex items-center" aria-label="DrinkBring Control home">
          <BrandMark />
        </Link>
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
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-md pl-4 pr-3 py-2 text-sm",
                        "transition-colors duration-150 cursor-pointer",
                        active
                          ? "bg-surface-2 text-cream ring-1 ring-line-strong/25"
                          : "text-cream-muted hover:bg-surface/70 hover:text-cream",
                      )}
                    >
                      {active ? (
                        <span
                          aria-hidden
                          className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full bg-brass shadow-[0_0_10px_hsl(38_72%_60%/0.55)]"
                        />
                      ) : null}
                      <Icon
                        className={cn(
                          "size-4 shrink-0 transition-colors",
                          active ? "text-brass" : "text-cream-faint group-hover:text-cream",
                        )}
                      />
                      <span className="flex-1">{t(item.labelKey)}</span>
                      {item.badge ? (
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
        <div className="rounded-md border border-brass/30 bg-brass/5 p-3">
          <div className="flex items-center gap-2 text-xs text-brass">
            <Icons.shield className="size-3.5" />
            <span className="font-medium">Сесия защитена</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-cream-faint">
            RLS активен. Цените и поръчките са видими само за вашия екип.
          </p>
        </div>
      </div>
    </aside>
  );
}
