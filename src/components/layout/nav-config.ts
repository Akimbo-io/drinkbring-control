import { Icons } from "@/components/ui/icons";
import type { DictKey } from "@/lib/i18n";

/** Keys into the live approval-queue counts (see getQueueCounts in pulse-metrics). */
export type NavCountKey = "catalog" | "blog" | "mail";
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

export const navSections: NavSection[] = [
  {
    labelKey: "nav.section.operations",
    items: [
      { href: "/", labelKey: "nav.pulse", icon: "gauge" },
      { href: "/catalog", labelKey: "nav.catalog", icon: "boxes", countKey: "catalog" },
      { href: "/competitors", labelKey: "nav.competitors", icon: "radar" },
    ],
  },
  {
    labelKey: "nav.section.growth",
    items: [
      { href: "/social", labelKey: "nav.social", icon: "sparkles" },
      { href: "/blog", labelKey: "nav.blog", icon: "pen", badge: "ново", countKey: "blog" },
      { href: "/studio", labelKey: "nav.studio", icon: "wand", badge: "ново" },
      { href: "/export", labelKey: "nav.export", icon: "globe" },
    ],
  },
  {
    labelKey: "nav.section.tools",
    items: [
      { href: "/mail", labelKey: "nav.mail", icon: "inbox", countKey: "mail" },
      { href: "/digest", labelKey: "nav.digest", icon: "newspaper" },
      { href: "/log", labelKey: "nav.log", icon: "clock" },
      { href: "/settings", labelKey: "nav.settings", icon: "cog" },
    ],
  },
];
