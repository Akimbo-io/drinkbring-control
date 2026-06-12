"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Icons } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { navSections } from "./nav-config";
import { useLocale } from "./locale-provider";
import { BrandMark } from "./brand-mark";
import { cn } from "@/lib/cn";

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export function MobileNav() {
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
                          className={cn(
                            "flex items-center gap-3 rounded-md px-3 py-2 text-sm",
                            active
                              ? "bg-surface-2 text-cream"
                              : "text-cream-muted hover:bg-surface/60 hover:text-cream",
                          )}
                        >
                          <Icon className={cn("size-4", active ? "text-brass" : "text-cream-faint")} />
                          <span>{t(item.labelKey)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
