/**
 * Frina's monthly content template (WhatsApp, 2026-09-11, answers 2026-09-2x).
 * Pure functions only: no I/O, safe to import from client components.
 *
 * Weeks are numbered from the first Monday of the month; days before it get
 * nothing. Times are Sofia wall-clock.
 *
 *   Week 1  the 7 newest products, one a day Mon–Sun at 19:00
 *           + one drinks-news post (distillery, winery, new product, cocktail),
 *             Wednesday 12:00
 *   Week 2  gift ideas for the sign active that week: Mon woman, Tue man,
 *           Wed woman, Thu man, Fri woman, Sat man (19:00);
 *           Sunday repeats Monday's (12:00) and Tuesday's (19:00) posts
 *   Week 3  two-bottle deals: Mon wine, Wed vodka, Fri whisky (12:00);
 *           cocktails Friday 19:00; a product story video Saturday 19:00
 *   Week 4+ empty until Frina says what goes there
 *
 * Nov/Dec Black Friday and Christmas offers come from their e-mail campaign
 * and are added by hand.
 */

export type PlanSlotKind = "photo" | "video" | "carousel";

export type SlotTemplate =
  | "new_product"
  | "news"
  | "zodiac_gift"
  | "bundle_deal"
  | "cocktail"
  | "story_video"
  | "repost";

export type Gender = "жена" | "мъж";
export type DealCategory = "вино" | "водка" | "уиски";

export type SlotSeed = {
  slot_at: string;
  kind: PlanSlotKind;
  week: number;
  dayLabel: string;
  template: SlotTemplate;
  /** zodiac_gift: who the gift is for. */
  gender?: Gender;
  /** bundle_deal: what the two bottles are. */
  deal?: DealCategory;
  /** repost: index in the same array of the slot being repeated. */
  repostOf?: number;
};

export const TEMPLATE_LABEL: Record<SlotTemplate, string> = {
  new_product: "Нов продукт",
  news: "Новина",
  zodiac_gift: "Подарък по зодия",
  bundle_deal: "Двойна оферта",
  cocktail: "Коктейл",
  story_video: "Видео история",
  repost: "Повторение",
};

export const WEEK_TITLE: Record<number, string> = {
  1: "Новите продукти на месеца",
  2: "Подаръци по зодия",
  3: "Оферти, коктейли и истории",
};

const DAY_LABEL = ["неделя", "понеделник", "вторник", "сряда", "четвъртък", "петък", "събота"];

/** Sofia wall-clock -> ISO instant. Europe/Sofia is UTC+3 in summer, UTC+2 in winter. */
export function sofiaToIso(y: number, m: number, d: number, hour: number): string {
  // last Sunday of March 01:00 UTC .. last Sunday of October 01:00 UTC is summer time
  const lastSunday = (mo: number) => {
    const x = new Date(Date.UTC(y, mo, 0));
    x.setUTCDate(x.getUTCDate() - x.getUTCDay());
    return x;
  };
  const t = Date.UTC(y, m - 1, d, hour);
  const summer = t >= lastSunday(3).getTime() + 3600e3 && t < lastSunday(10).getTime() + 3600e3;
  return new Date(t - (summer ? 3 : 2) * 3600e3).toISOString();
}

/** Day of month of the first Monday. */
export function firstMonday(y: number, m: number): number {
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  return 1 + ((8 - dow) % 7);
}

/** The month's slots in Frina's template, in time order. */
export function monthSlots(month: string): SlotSeed[] {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = firstMonday(y, m);
  const out: SlotSeed[] = [];
  const at = (d: number, hour: number) => sofiaToIso(y, m, d, hour);
  const label = (d: number) => DAY_LABEL[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const push = (d: number, hour: number, seed: Omit<SlotSeed, "slot_at" | "dayLabel">) => {
    if (d >= 1 && d <= days) out.push({ slot_at: at(d, hour), dayLabel: label(d), ...seed });
  };

  // Week 1
  for (let i = 0; i < 7; i++) push(start + i, 19, { kind: "photo", week: 1, template: "new_product" });
  push(start + 2, 12, { kind: "photo", week: 1, template: "news" });

  // Week 2
  const w2 = start + 7;
  const genders: Gender[] = ["жена", "мъж", "жена", "мъж", "жена", "мъж"];
  const w2Start = out.length;
  for (let i = 0; i < 6; i++) push(w2 + i, 19, { kind: "photo", week: 2, template: "zodiac_gift", gender: genders[i] });
  const monIdx = out.findIndex((s, i) => i >= w2Start && s.template === "zodiac_gift");
  if (monIdx >= 0) {
    push(w2 + 6, 12, { kind: "photo", week: 2, template: "repost", repostOf: monIdx });
    if (out[monIdx + 1]?.template === "zodiac_gift") {
      push(w2 + 6, 19, { kind: "photo", week: 2, template: "repost", repostOf: monIdx + 1 });
    }
  }

  // Week 3
  const w3 = start + 14;
  push(w3, 19, { kind: "photo", week: 3, template: "bundle_deal", deal: "вино" });
  push(w3 + 2, 19, { kind: "photo", week: 3, template: "bundle_deal", deal: "водка" });
  push(w3 + 4, 12, { kind: "photo", week: 3, template: "bundle_deal", deal: "уиски" });
  push(w3 + 4, 19, { kind: "photo", week: 3, template: "cocktail" });
  push(w3 + 5, 19, { kind: "video", week: 3, template: "story_video" });

  return out.sort((a, b) => a.slot_at.localeCompare(b.slot_at));
}

/** "YYYY-MM-01" of the Sofia-local month an instant falls in. */
export function monthOf(iso: string): string {
  const local = new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" }); // YYYY-MM-DD
  return `${local.slice(0, 7)}-01`;
}

/**
 * The template of a stored slot, recovered from its time: the plan is always
 * generated from `monthSlots`, so a slot's instant identifies it. Null for a
 * slot that is not in the template (a hand-added one, or an old plan).
 */
export function slotTemplate(slotAt: string): SlotSeed | null {
  const t = Date.parse(slotAt);
  return monthSlots(monthOf(slotAt)).find((s) => Date.parse(s.slot_at) === t) ?? null;
}

// --- zodiac -----------------------------------------------------------------

export type ZodiacKey =
  | "aries" | "taurus" | "gemini" | "cancer" | "leo" | "virgo"
  | "libra" | "scorpio" | "sagittarius" | "capricorn" | "aquarius" | "pisces";

export type Zodiac = { key: ZodiacKey; name: string; from: [number, number] };

/** In calendar order from Aries; `from` is the [month, day] the sign starts. */
export const ZODIAC: Zodiac[] = [
  { key: "aries", name: "Овен", from: [3, 21] },
  { key: "taurus", name: "Телец", from: [4, 20] },
  { key: "gemini", name: "Близнаци", from: [5, 21] },
  { key: "cancer", name: "Рак", from: [6, 21] },
  { key: "leo", name: "Лъв", from: [7, 23] },
  { key: "virgo", name: "Дева", from: [8, 23] },
  { key: "libra", name: "Везни", from: [9, 23] },
  { key: "scorpio", name: "Скорпион", from: [10, 23] },
  { key: "sagittarius", name: "Стрелец", from: [11, 22] },
  { key: "capricorn", name: "Козирог", from: [12, 22] },
  { key: "aquarius", name: "Водолей", from: [1, 20] },
  { key: "pisces", name: "Риби", from: [2, 19] },
];

const BY_START = [...ZODIAC].sort((a, b) => b.from[0] * 100 + b.from[1] - (a.from[0] * 100 + a.from[1]));

export function zodiacSign(month: number, day: number): Zodiac {
  const n = month * 100 + day;
  // The latest start date not after this day; before Jan 20 it is still Capricorn.
  return BY_START.find((z) => n >= z.from[0] * 100 + z.from[1]) ?? ZODIAC[9];
}

/** The sign active in week 2 (Frina: "the one during the second week"). */
export function zodiacForMonth(month: string): Zodiac {
  const [y, m] = month.split("-").map(Number);
  const d = firstMonday(y, m) + 7;
  const date = new Date(Date.UTC(y, m - 1, d));
  return zodiacSign(date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * Flavour notes per sign, the placeholder until Aleksandra's list arrives.
 * Stored copy lives in app_settings.zodiac_notes and overrides these.
 */
export const ZODIAC_DEFAULT_NOTES: Record<ZodiacKey, string> = {
  aries: "смели, наситени вкусове: торфено уиски, тъмен ром, пикантна текила",
  taurus: "плътни, сладки и земни: коняк, бърбън, пълнотелo червено вино, шоколад",
  gemini: "леки и разнообразни: джин с тоник, просеко, коктейлни комплекти",
  cancer: "меки и уютни: ликьор, крем ликьор, десертно вино, топло розе",
  leo: "престиж и блясък: шампанско, премиум уиски, златни етикети",
  virgo: "чисти и прецизни: сухо бяло вино, кристална водка, класически джин",
  libra: "балансирани и елегантни: просеко, розе, лек джин, ароматен вермут",
  scorpio: "дълбоки и интензивни: торфено уиски, отлежал ром, силно червено вино",
  sagittarius: "приключенски и екзотични: мескал, ром от Карибите, японско уиски",
  capricorn: "класика и традиция: шотландско уиски, коняк, зряло червено вино",
  aquarius: "необичайни и модерни: крафт джин, натурално вино, нови марки",
  pisces: "меки и мечтателни: пенливо вино, сладък ликьор, розе, бял ром",
};
