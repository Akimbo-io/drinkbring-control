/**
 * DrinkBring monthly content calendar (client brief, 11-14 Sep 2026).
 *
 * Pure and dependency-free so the plan generator (server), the plan screen
 * (client) and the print script share one definition of "which post goes on
 * which day". Nothing here talks to a database or an API.
 *
 * Weeks are Monday to Sunday. Week 1 starts on the first Monday of the month;
 * the month's plan runs until the day before the next month's first Monday,
 * so consecutive months never overlap and no day is orphaned.
 *
 *   Week 1  the 7 newest products (one a day, carousel of the 3 site images,
 *           shortened site description, product link) + ONE drinks-world
 *           news item (distillery, winery, new product or cocktail).
 *   Week 2  gift ideas by the zodiac sign of that week. Mon woman, Tue man,
 *           Wed woman, Thu man, Fri woman, Sat man; Sunday reposts Monday's
 *           and Tuesday's posts. Each post = one gift with its link.
 *   Week 3  "double offers" (two-bottle bundles): Monday wine, Wednesday
 *           vodka, Friday whisky (Frina, mid-Sep). Alexandra and Adam give the
 *           bottles and the price each month, DrinkBring launches the promo on
 *           the site, the agent only writes the post. Friday also carries the
 *           cocktail post, Saturday the video story. Tue, Thu and Sun stay
 *           empty. Cocktails and videos only in week 3.
 *   Week 4+ not defined yet by DrinkBring: no posts, a visible placeholder.
 */

export type CalendarSlotKind = "photo" | "video" | "carousel";

export type CalendarSlotType =
  | "new_product"
  | "news"
  | "zodiac_woman"
  | "zodiac_man"
  | "repost"
  | "double_offer"
  | "cocktail"
  | "video_story";

export type CalendarSeed = {
  /** 1-based order in the month; the model answers by this number. */
  i: number;
  slot_at: string; // ISO instant (Sofia wall clock converted)
  date: string; // YYYY-MM-DD (Sofia)
  weekday: string; // "понеделник"
  week: number;
  type: CalendarSlotType;
  kind: CalendarSlotKind;
  channels: string[];
  /** Short Bulgarian label for the card, e.g. "Нов продукт 3 от 7". */
  label: string;
  /** A theme idea from the client's rotation list, where the scheme leaves freedom. */
  angle: string | null;
  productIndex?: number; // new_product: 0..6, newest first
  offerIndex?: number; // double_offer: index into OFFER_SPIRITS
  spirit?: OfferSpirit["key"]; // double_offer: which drink the bundle is
  repostOf?: number; // repost: i of the original slot
};

export type CalendarWeek = {
  week: number;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  title: string;
  description: string;
  defined: boolean; // false = waiting for DrinkBring
};

export type ZodiacSign = { key: string; name: string; start: [number, number] };

export type MonthCalendar = {
  month: string; // YYYY-MM-01
  sign: ZodiacSign;
  weeks: CalendarWeek[];
  seeds: CalendarSeed[];
};

export const WEEKDAYS_BG = ["неделя", "понеделник", "вторник", "сряда", "четвъртък", "петък", "събота"];

/** Ordered by start date within the year (Capricorn wraps across New Year). */
export const ZODIAC: ZodiacSign[] = [
  { key: "aquarius", name: "Водолей", start: [1, 20] },
  { key: "pisces", name: "Риби", start: [2, 19] },
  { key: "aries", name: "Овен", start: [3, 21] },
  { key: "taurus", name: "Телец", start: [4, 20] },
  { key: "gemini", name: "Близнаци", start: [5, 21] },
  { key: "cancer", name: "Рак", start: [6, 21] },
  { key: "leo", name: "Лъв", start: [7, 23] },
  { key: "virgo", name: "Дева", start: [8, 23] },
  { key: "libra", name: "Везни", start: [9, 23] },
  { key: "scorpio", name: "Скорпион", start: [10, 23] },
  { key: "sagittarius", name: "Стрелец", start: [11, 22] },
  { key: "capricorn", name: "Козирог", start: [12, 22] },
];

export function zodiacFor(month: number, day: number): ZodiacSign {
  let sign = ZODIAC[ZODIAC.length - 1]; // Capricorn until Jan 19
  for (const z of ZODIAC) {
    if (month > z.start[0] || (month === z.start[0] && day >= z.start[1])) sign = z;
  }
  return sign;
}

/**
 * Theme ideas the client wants rotated (Sep 2026 brief). `months` limits the
 * seasonal ones; `use` says which free slot the idea fits.
 */
type ThemeUse = "gift" | "mood" | "story" | "offer";
export const THEME_IDEAS: Array<{ label: string; use: ThemeUse[]; months?: number[] }> = [
  { label: "Рождениците на месеца", use: ["gift"] },
  { label: "Имен ден", use: ["gift"] },
  { label: "Юбилей", use: ["gift"] },
  { label: "Подарък за кумовете", use: ["gift"] },
  { label: "Кръщене", use: ["gift"] },
  { label: "Корпоративен подарък", use: ["gift", "offer"], months: [10, 11, 12] },
  { label: "Коледа", use: ["gift", "offer", "mood"], months: [11, 12] },
  { label: "Великден", use: ["gift", "offer"], months: [3, 4, 5] },
  { label: "Сезонът", use: ["mood", "story", "offer"] },
  { label: "Историята на напитката", use: ["story"] },
  { label: "Коктейли у дома", use: ["mood", "story"] },
  { label: "Летни любимци", use: ["mood", "offer"], months: [6, 7, 8] },
  { label: "Парти на балкона или в градината", use: ["mood", "offer"], months: [5, 6, 7, 8, 9] },
  { label: "На яхта", use: ["mood", "story"], months: [6, 7, 8, 9] },
  { label: "Край камината", use: ["mood", "story", "offer"], months: [10, 11, 12, 1, 2, 3] },
  { label: "Парти в офиса или шоурума", use: ["offer"] },
  { label: "Ергенско или моминско парти", use: ["offer"], months: [4, 5, 6, 7, 8, 9] },
  { label: "За него", use: ["offer"] },
  { label: "За нея", use: ["offer"] },
];

/** Ideas that fit a slot use in this month, rotated so each month starts elsewhere. */
export function anglesFor(month: string, use: ThemeUse): string[] {
  const [y, m] = month.split("-").map(Number);
  const fit = THEME_IDEAS.filter((t) => t.use.includes(use) && (!t.months || t.months.includes(m))).map((t) => t.label);
  if (fit.length === 0) return [];
  const shift = (y * 12 + m) % fit.length;
  return [...fit.slice(shift), ...fit.slice(0, shift)];
}

/** Sofia wall-clock -> ISO instant. Europe/Sofia is UTC+3 in summer, UTC+2 in winter. */
export function sofiaToIso(y: number, m: number, d: number, hour: number): string {
  // last Sunday of March 01:00 UTC .. last Sunday of October 01:00 UTC is summer time
  const lastSunday = (mo: number) => { const x = new Date(Date.UTC(y, mo, 0)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x; };
  const t = Date.UTC(y, m - 1, d, hour);
  const summer = t >= lastSunday(3).getTime() + 3600e3 && t < lastSunday(10).getTime() + 3600e3;
  return new Date(t - (summer ? 3 : 2) * 3600e3).toISOString();
}

/** Day of month of the first Monday. */
export function firstMonday(y: number, m: number): number {
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return ((1 - dow + 7) % 7) + 1;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function channelsForKind(kind: CalendarSlotKind): string[] {
  return kind === "photo" ? ["facebook", "instagram"] : ["instagram", "tiktok", "facebook"];
}

export const NEW_PRODUCTS_PER_MONTH = 7;
/** Week 3 double offers, in calendar order: weekday offset (0 = Monday) + drink. */
export type OfferSpirit = { key: "wine" | "vodka" | "whisky"; label: string; offset: number; example: string };
export const OFFER_SPIRITS: OfferSpirit[] = [
  { key: "wine", label: "вино", offset: 0, example: "напр. Каберне Совиньон + Мерло, 750 ml" },
  { key: "vodka", label: "водка", offset: 2, example: "напр. Absolut 700 ml + Finlandia 700 ml" },
  { key: "whisky", label: "уиски", offset: 4, example: "напр. Jameson 700 ml + Bushmills 700 ml" },
];
export const DOUBLE_OFFERS_PER_MONTH = OFFER_SPIRITS.length;

export function buildCalendar(month: string): MonthCalendar {
  const [y, m] = month.split("-").map(Number);
  const start = firstMonday(y, m);
  const nextY = m === 12 ? y + 1 : y, nextM = m === 12 ? 1 : m + 1;
  const startDate = new Date(Date.UTC(y, m - 1, start));
  const nextStart = new Date(Date.UTC(nextY, nextM - 1, firstMonday(nextY, nextM)));
  const weekCount = Math.round((nextStart.getTime() - startDate.getTime()) / (7 * 86400e3));
  const dayOf = (week: number, offset: number) => new Date(Date.UTC(y, m - 1, start + (week - 1) * 7 + offset));

  // Week 2's sign = the sign of its Thursday (the middle day), so a sign change
  // late in the week cannot flip it.
  const thu2 = dayOf(2, 3);
  const sign = zodiacFor(thu2.getUTCMonth() + 1, thu2.getUTCDate());

  const seeds: Omit<CalendarSeed, "i">[] = [];
  const add = (week: number, offset: number, hour: number, s: Omit<CalendarSeed, "i" | "slot_at" | "date" | "weekday" | "week" | "channels">) => {
    const d = dayOf(week, offset);
    seeds.push({
      ...s,
      week,
      date: ymd(d),
      weekday: WEEKDAYS_BG[d.getUTCDay()],
      slot_at: sofiaToIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour),
      channels: channelsForKind(s.kind),
    });
  };

  // Week 1: seven newest products, one a day at 19:00; the news on Wednesday at 12:00.
  for (let k = 0; k < NEW_PRODUCTS_PER_MONTH; k++) {
    if (k === 2) add(1, 2, 12, { type: "news", kind: "photo", label: "Новина от света на напитките", angle: null });
    add(1, k, 19, { type: "new_product", kind: "carousel", label: `Нов продукт ${k + 1} от ${NEW_PRODUCTS_PER_MONTH}`, angle: null, productIndex: k });
  }

  // Week 2: zodiac gifts, woman/man alternating, Sunday reposts Mon + Tue.
  const gift = anglesFor(month, "gift");
  for (let k = 0; k < 6; k++) {
    const woman = k % 2 === 0;
    add(2, k, 19, {
      type: woman ? "zodiac_woman" : "zodiac_man",
      kind: "photo",
      label: `${sign.name}: подарък за ${woman ? "нея" : "него"}`,
      angle: gift.length ? gift[k % gift.length] : null,
    });
  }
  add(2, 6, 12, { type: "repost", kind: "photo", label: "Повторение на понеделник", angle: null });
  add(2, 6, 19, { type: "repost", kind: "photo", label: "Повторение на вторник", angle: null });

  // Week 3: Mon wine offer, Wed vodka offer, Fri whisky offer (12:00) +
  // cocktail (19:00), Sat video story. Tue, Thu and Sun stay empty.
  const offer = anglesFor(month, "offer");
  const mood = anglesFor(month, "mood");
  const story = anglesFor(month, "story");
  OFFER_SPIRITS.forEach((sp, o) => {
    add(3, sp.offset, sp.offset === 4 ? 12 : 19, { type: "double_offer", kind: "photo", label: `Двойна оферта: ${sp.label}`, angle: offer.length ? offer[o % offer.length] : null, offerIndex: o, spirit: sp.key });
    if (sp.offset === 4) add(3, 4, 19, { type: "cocktail", kind: "photo", label: "Коктейл", angle: mood[0] ?? null });
  });
  add(3, 5, 19, { type: "video_story", kind: "video", label: "Видео история", angle: story.find((a) => a !== mood[0]) ?? null });

  const numbered: CalendarSeed[] = seeds.map((s, idx) => ({ ...s, i: idx + 1 }));
  const byDate = (date: string, type: CalendarSlotType) => numbered.find((s) => s.date === date && s.type === type);
  const mon2 = ymd(dayOf(2, 0)), tue2 = ymd(dayOf(2, 1));
  for (const s of numbered) {
    if (s.type !== "repost") continue;
    const orig = s.label.endsWith("понеделник") ? byDate(mon2, "zodiac_woman") : byDate(tue2, "zodiac_man");
    s.repostOf = orig?.i;
  }

  const weeks: CalendarWeek[] = [];
  for (let w = 1; w <= weekCount; w++) {
    const from = ymd(dayOf(w, 0)), to = ymd(dayOf(w, 6));
    if (w === 1) weeks.push({ week: w, from, to, defined: true, title: "Нови продукти и новина", description: "Седемте най-нови продукта в магазина, по един на ден, с трите снимки от сайта, кратко описание и линк. Плюс една новина от света на напитките." });
    else if (w === 2) weeks.push({ week: w, from, to, defined: true, title: `Подаръци по зодия: ${sign.name}`, description: "Понеделник за нея, вторник за него и така до събота. Всеки пост е един подарък с линк. В неделя повтаряме постовете от понеделник и вторник." });
    else if (w === 3) weeks.push({ week: w, from, to, defined: true, title: "Двойни оферти, коктейл и видео", description: "Понеделник оферта вино, сряда оферта водка, петък оферта уиски. Две бутилки в комплект: бутилките и цената дават Александра и Адам, DrinkBring пуска промоцията в сайта, агентът пише само поста. В петък и коктейл, в събота видео история." });
    else weeks.push({ week: w, from, to, defined: false, title: "Ще се уточни от DrinkBring", description: "За тази седмица още няма схема. Агентът не измисля нищо, докато DrinkBring не каже какво да има." });
  }

  return { month, sign, weeks, seeds: numbered };
}

/** Which calendar week a date (YYYY-MM-DD) falls in, or null if outside the month's plan. */
export function weekOfDate(cal: MonthCalendar, date: string): number | null {
  const w = cal.weeks.find((x) => date >= x.from && date <= x.to);
  return w ? w.week : null;
}

/** Sofia calendar date of an ISO instant. */
export function sofiaDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Sofia" });
}

/* ------------------------------------------------- client inputs (app_settings) */

export type DoubleOfferInput = { bottles: string; price: string };
export type MonthInputs = { offers: DoubleOfferInput[]; week4_note: string };
export type ZodiacTexts = Record<string, string>;

export const zodiacSettingKey = "social_zodiac_texts";
export const monthInputsKey = (month: string) => `social_plan_inputs:${month.slice(0, 7)}`;

export function normalizeMonthInputs(v: unknown): MonthInputs {
  const o = (v && typeof v === "object" ? v : {}) as { offers?: unknown; week4_note?: unknown };
  const offers = Array.from({ length: DOUBLE_OFFERS_PER_MONTH }, (_, k) => {
    const r = (Array.isArray(o.offers) ? o.offers[k] : null) as { bottles?: unknown; price?: unknown } | null;
    return { bottles: String(r?.bottles ?? "").trim().slice(0, 300), price: String(r?.price ?? "").trim().slice(0, 60) };
  });
  return { offers, week4_note: String(o.week4_note ?? "").trim().slice(0, 2000) };
}

/** Plain text excerpt of the site description, cut on a sentence for social. */
export function descriptionExcerpt(html: string | null | undefined, max = 320): string {
  if (!html) return "";
  const text = html
    .replace(/<\s*br\s*\/?>/gi, " ")
    .replace(/<\/(p|li|h\d)>/gi, ". ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .replace(/(\.\s*){2,}/g, ". ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const dot = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return (dot > max * 0.4 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, "") + "...").trim();
}
