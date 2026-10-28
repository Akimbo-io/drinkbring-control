import { Icons } from "@/components/ui/icons";
import type { DictKey } from "@/lib/i18n";

/** Keys into the live approval-queue counts (see getQueueCounts in pulse-metrics). */
export type NavCountKey = "catalog" | "reviewQueue" | "blog" | "requests";
export type NavCounts = Partial<Record<NavCountKey, number>>;

export type NavItem = {
  href: string;
  labelKey: DictKey;
  icon: keyof typeof Icons;
  /** Static text badge (e.g. "ново") for items without a live count. */
  badge?: string;
  /**
   * When set, the sidebar shows a live numeric badge from NavCounts instead
   * of the static badge. A count of 0 renders no badge at all.
   */
  countKey?: NavCountKey;
};

export type NavSection = {
  labelKey: DictKey;
  items: NavItem[];
};

/**
 * The single active nav href for a pathname: the LONGEST matching item wins, so
 * a nested route (/catalog/queue) lights up its own item instead of also
 * highlighting the parent prefix (/catalog). "/" only matches exactly.
 */
export function activeNavHref(pathname: string, sections: NavSection[]): string | null {
  let best: string | null = null;
  for (const section of sections) {
    for (const { href } of section.items) {
      const match =
        href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
      if (match && (best === null || href.length > best.length)) best = href;
    }
  }
  return best;
}

export const navSections: NavSection[] = [
  {
    labelKey: "nav.section.operations",
    items: [
      { href: "/", labelKey: "nav.pulse", icon: "gauge" },
      { href: "/catalog", labelKey: "nav.catalog", icon: "boxes", countKey: "catalog" },
      { href: "/catalog/queue", labelKey: "nav.reviewQueue", icon: "inbox", countKey: "reviewQueue" },
      { href: "/catalog/reconcile", labelKey: "nav.forEdit", icon: "edit", badge: "ново" },
      { href: "/competitors", labelKey: "nav.competitors", icon: "radar" },
    ],
  },
  {
    labelKey: "nav.section.growth",
    items: [
      { href: "/social", labelKey: "nav.social", icon: "sparkles" },
      { href: "/social/plan", labelKey: "nav.socialPlan", icon: "calendar", badge: "ново" },
      { href: "/blog", labelKey: "nav.blog", icon: "pen", badge: "ново", countKey: "blog" },
      { href: "/studio", labelKey: "nav.studio", icon: "wand", badge: "ново" },
    ],
  },
  {
    labelKey: "nav.section.tools",
    items: [
      { href: "/digest", labelKey: "nav.digest", icon: "newspaper" },
      { href: "/credits", labelKey: "nav.credits", icon: "coins" },
      { href: "/requests", labelKey: "nav.requests", icon: "chat", countKey: "requests" },
      { href: "/log", labelKey: "nav.log", icon: "clock" },
      { href: "/settings", labelKey: "nav.settings", icon: "cog" },
    ],
  },
];
