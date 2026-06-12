import { Icons } from "@/components/ui/icons";
import type { DictKey } from "@/lib/i18n";

export type NavItem = {
  href: string;
  labelKey: DictKey;
  icon: keyof typeof Icons;
  badge?: string;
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
      { href: "/catalog", labelKey: "nav.catalog", icon: "boxes" },
      { href: "/competitors", labelKey: "nav.competitors", icon: "radar" },
    ],
  },
  {
    labelKey: "nav.section.growth",
    items: [
      { href: "/social", labelKey: "nav.social", icon: "sparkles" },
      { href: "/blog", labelKey: "nav.blog", icon: "pen", badge: "ново" },
      { href: "/studio", labelKey: "nav.studio", icon: "wand", badge: "ново" },
      { href: "/export", labelKey: "nav.export", icon: "globe" },
    ],
  },
  {
    labelKey: "nav.section.tools",
    items: [
      { href: "/mail", labelKey: "nav.mail", icon: "inbox" },
      { href: "/digest", labelKey: "nav.digest", icon: "newspaper" },
      { href: "/settings", labelKey: "nav.settings", icon: "cog" },
    ],
  },
];
