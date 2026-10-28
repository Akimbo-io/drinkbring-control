/**
 * Monthly social content plan (contract Приложение 1, A.3.1), following the
 * calendar DrinkBring defined on 11-14 Sep 2026 (see social-calendar.ts):
 * week 1 new products + one news item, week 2 zodiac gifts, week 3 double
 * offers + cocktail + video story, week 4 waiting for DrinkBring.
 *
 * The calendar (which post on which day) is fixed in code; one Claude call
 * only writes the texts and picks products where the scheme leaves room.
 * Client inputs (double offers, zodiac descriptions, week 4 note) live in
 * app_settings, so no schema change was needed. The operator approves slots
 * one by one; an approved slot becomes a social_posts draft in the existing
 * queue, so publishing keeps its single approval gate.
 *
 * Pure helpers are exported and unit tested in scripts/_social-plan.test.mts;
 * scripts/_social-plan-print.mts prints a month without DB or API calls.
 */
import { callClaude, DEFAULT_MODEL } from "@/lib/anthropic";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getCompetitorPriceData } from "@/lib/competitors";
import { getSetting } from "@/lib/app-settings";
import { PRODUCT_DATE_SELECT, isRecentProduct, type ProductRecency } from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import {
  buildCalendar,
  OFFER_SPIRITS,
  descriptionExcerpt,
  monthInputsKey,
  normalizeMonthInputs,
  NEW_PRODUCTS_PER_MONTH,
  zodiacSettingKey,
  type CalendarSeed,
  type MonthCalendar,
  type MonthInputs,
  type ZodiacTexts,
} from "@/lib/social-calendar";

export { sofiaToIso, channelsForKind, buildCalendar } from "@/lib/social-calendar";

export type PlanSlotKind = "photo" | "video" | "carousel";
export type PlanSlotStatus = "planned" | "drafted" | "skipped";

export type PlanSlot = {
  id: number;
  plan_id: number;
  slot_at: string;
  channels: string[];
  kind: PlanSlotKind;
  product_id: number | null;
  product_name: string | null;
  theme: string | null;
  caption: string | null;
  visual_brief: string | null;
  audience: string | null;
  rationale: string | null;
  status: PlanSlotStatus;
  post_id: number | null;
};

export type ContentPlan = {
  id: number;
  month: string; // YYYY-MM-01
  status: string;
  lead: string | null;
  themes: Array<{ week: number; theme: string; why: string }>;
  model: string | null;
  created_at: string;
  slots: PlanSlot[];
};

/* ----------------------------------------------------------------- pure */

/** "2026-11" -> first day, validated. */
export function parseMonth(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(input.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  if (y < 2024 || y > 2100 || mo < 1 || mo > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

export function monthLabelBg(month: string): string {
  const names = ["януари", "февруари", "март", "април", "май", "юни", "юли", "август", "септември", "октомври", "ноември", "декември"];
  const [y, m] = month.split("-").map(Number);
  return `${names[m - 1]} ${y}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}


/** Bulgarian retail moments that shape a month's plan. Day = day of month. */
export function seasonalEvents(month: string): Array<{ day: number; name: string; angle: string }> {
  const [y, m] = month.split("-").map(Number);
  const events: Array<{ day: number; name: string; angle: string }> = [];
  const push = (day: number, name: string, angle: string) => events.push({ day, name, angle });
  switch (m) {
    case 1: push(1, "Нова година", "махмурлук и леки напитки, планове за годината"); push(6, "Йордановден", "Йордан, Йорданка: подарък за именник"); push(7, "Ивановден", "най-многобройният имен ден в България"); push(21, "Ден на родилната помощ", "вечер за майките"); break;
    case 2: push(14, "Свети Валентин и Трифон Зарезан", "вино за двама, ракия и вино за лозарите"); break;
    case 3: push(1, "Баба Марта", "мартеници, свеж старт"); push(3, "Трети март", "българско: ракия, вино, мастика"); push(8, "Осми март", "подарък за жена: просеко, ликьор, розе"); break;
    case 4: { const e = easterOrthodox(y); if (e.month === 4) push(e.day, "Великден", "червено вино и ракия за трапезата"); push(1, "Първи април", "лек, шеговит тон"); break; }
    case 5: { const e = easterOrthodox(y); if (e.month === 5) push(e.day, "Великден", "червено вино и ракия за трапезата"); push(6, "Гергьовден", "агне, ракия, вино, най-големият пролетен празник"); push(24, "24 май", "празнично, българско"); break; }
    case 6: push(1, "Начало на лятото", "джин и тоник, розе, просеко, коктейли"); push(21, "Най-дългият ден", "аперол, шприц, летни коктейли"); break;
    case 7: push(1, "Море и отпуски", "леки коктейли, розе, бира не; ром и текила"); break;
    case 8: push(15, "Голяма Богородица", "Мария: най-честият именник"); push(30, "Край на лятото", "последни коктейли, уиски сезонът наближава"); break;
    case 9: push(15, "Първи учебен ден", "родители: вечер за възрастни"); push(22, "Ден на независимостта", "българско"); break;
    case 10: push(1, "Сезонът на уискито", "как се пие, откъде идва"); push(26, "Димитровден", "Димитър, Димитрина: подарък за именник"); push(31, "Хелоуин", "тъмни ромове, торфено уиски, без костюми и деца"); break;
    case 11: { const bf = blackFriday(y); push(8, "Архангеловден", "Михаил, Ангел, Рангел"); push(bf - 7, "Седмица преди Черен петък", "запомни цената, без промо"); push(bf, "Черен петък", "един продукт на ден с ясна цена, без общи проценти"); push(bf + 3, "Cyber Monday", "повторение на трите най-силни оферти"); break; }
    case 12: push(6, "Никулден", "бяло вино и просеко за рибата, Никола и Николай"); push(15, "Последен ден за поръчки с доставка до Коледа", "обявете го"); push(24, "Бъдни вечер", "семейна трапеза, вино"); push(25, "Коледа", "подаръчни комплекти, премиум уиски и коняк, ликьори"); push(27, "Стефановден", "Стефан, Стефка"); push(31, "Нова година", "шампанско, просеко, спуманте"); break;
  }
  return events.sort((a, b) => a.day - b.day);
}

/** Black Friday = the Friday after the 4th Thursday of November. */
export function blackFriday(y: number): number {
  const first = new Date(Date.UTC(y, 10, 1)).getUTCDay(); // 0..6
  const firstThursday = 1 + ((4 - first + 7) % 7);
  return firstThursday + 21 + 1;
}

/** Orthodox Easter (Meeus Julian algorithm + Julian->Gregorian offset). */
export function easterOrthodox(y: number): { month: number; day: number } {
  const a = y % 4, b = y % 7, c = y % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  const jd = new Date(Date.UTC(y, month - 1, day));
  jd.setUTCDate(jd.getUTCDate() + 13); // Julian -> Gregorian (valid 1900..2099)
  return { month: jd.getUTCMonth() + 1, day: jd.getUTCDate() };
}

export type PlanProduct = {
  id: number;
  name: string;
  url: string | null;
  category: string | null;
  price: number | null;
  discount_price: number | null;
  stock_qty: number | null;
  image: string | null;
  /** Shortened plain-text site description (new products only). */
  excerpt?: string;
  date_added?: string | null;
};

export type PriceEdge = { name: string; ourPrice: number; marketAvg: number | null; rank: number; shops: number };

/** A drinks-world news candidate (from the daily news digest). */
export type NewsCandidate = { title: string; summary: string; source: string; url: string };

export type ModelSlot = {
  i: number;
  product: string;
  product_id: number | null;
  caption: string;
  visual: string;
  audience: string;
  why: string;
  news_index: number | null;
};

export type ModelPlan = {
  lead: string;
  slots: ModelSlot[];
};

export const PLAN_MODEL = DEFAULT_MODEL;

export function planSystemPrompt(): string {
  return `Ти пишеш съдържанието за социалните мрежи на DrinkBring, онлайн магазин за премиум напитки в България (Facebook, Instagram, TikTok).

Месецът следва точна схема, която собственикът е дал. Слотовете вече са разпределени по дни. Ти само пишеш текста и избираш продукт там, където слотът го иска. Не добавяй и не махай слотове.

Тон: продукт плюс история плюс начин на консумация. Пиши на естествен говорим български, кратки изречения, без жаргон, без емоджи, без тирета (—). Никакви празни рекламни думи (съвършен, легенда, магия, страст).

Правила за напитки: не свързвай напитката с успех, секс или шофиране, не показвай хора под 25. Не използвай думата „алкохол", казвай „напитка", „уиски", „вино" и т.н. Не пиши „Консумирай отговорно" и не слагай линкове: двете се добавят автоматично.

Цени се пишат така: „9,20 €". Не измисляй продукти: използвай САМО продукти от подадените списъци с точното им име и id. Не измисляй новини: използвай само подадените.

Отговаряй САМО с валиден JSON без markdown ограждане.`;
}

function priceLine(p: PlanProduct): string {
  const price = p.discount_price ?? p.price;
  return price != null ? `${price.toFixed(2).replace(".", ",")} €${p.discount_price != null ? " (промо)" : ""}` : "?";
}

function slotLine(s: CalendarSeed): string {
  const day = new Date(s.slot_at).toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", day: "numeric", month: "long" });
  return `${s.i}. ${s.weekday} ${day}, седмица ${s.week}: ${s.label}${s.angle ? ` (ъгъл: ${s.angle})` : ""}`;
}

/** Which seeds the model writes: not reposts, not offers still waiting for input, not product slots with no product. */
export function modelSeeds(cal: MonthCalendar, ctx: { newProducts: PlanProduct[]; inputs: MonthInputs; news: NewsCandidate[] }): CalendarSeed[] {
  return cal.seeds.filter((s) => {
    if (s.type === "repost") return false;
    if (s.type === "new_product") return ctx.newProducts[s.productIndex ?? -1] != null;
    if (s.type === "double_offer") return Boolean(ctx.inputs.offers[s.offerIndex ?? -1]?.bottles);
    if (s.type === "news") return ctx.news.length > 0;
    return true;
  });
}

export function planUserPrompt(args: {
  cal: MonthCalendar;
  seeds: CalendarSeed[];
  events: ReturnType<typeof seasonalEvents>;
  newProducts: PlanProduct[];
  catalog: PlanProduct[];
  news: NewsCandidate[];
  zodiacText: string | null;
  inputs: MonthInputs;
  edges: PriceEdge[];
}): string {
  const { cal, seeds, events, newProducts, catalog, news, zodiacText, inputs, edges } = args;
  const month = cal.month;
  const has = (t: CalendarSeed["type"]) => seeds.some((s) => s.type === t);
  const parts: string[] = [];
  parts.push(`Месец: ${monthLabelBg(month)}.`);
  parts.push(`ПОВОДИ ПРЕЗ МЕСЕЦА (ползвай ги за ъгъл, имените дни са добър повод за подарък):\n${events.map((e) => `- ${e.day} ${monthLabelBg(month).split(" ")[0]}: ${e.name}. ${e.angle}`).join("\n") || "- няма специални поводи"}`);
  parts.push(`СЛОТОВЕ ЗА ПИСАНЕ (точно тези номера):\n${seeds.map(slotLine).join("\n")}`);

  if (has("new_product")) {
    parts.push(`СЕДМИЦА 1, НОВИ ПРОДУКТИ. Всеки слот „Нов продукт N" е за N-тия продукт от този списък, с това id. Текстът е съкратено описание от сайта, пригодено за социални мрежи, 2 до 4 изречения. Снимките са трите от сайта, затова "visual" остави празно.
${newProducts.map((p, k) => `${k + 1}. #${p.id} | ${p.name} | ${p.category ?? ""} | ${priceLine(p)}\n   Описание от сайта: ${p.excerpt || "(няма описание)"}`).join("\n")}`);
  }
  if (has("news")) {
    parts.push(`НОВИНА ОТ СВЕТА НА НАПИТКИТЕ (един пост в месеца). Избери ЕДНА новина за дестилерия, винарна, нов продукт или коктейл, която е интересна за българския купувач, и я разкажи с 2 до 4 изречения на български. Върни номера ѝ в "news_index". Без product_id, освен ако продуктът е в каталога.
${news.map((n, k) => `[${k}] ${n.title}. ${n.summary} (${n.source})`).join("\n")}`);
  }
  if (has("zodiac_woman") || has("zodiac_man")) {
    parts.push(`СЕДМИЦА 2, ПОДАРЪЦИ ПО ЗОДИЯ: ${cal.sign.name}. Всеки пост е ЕДИН подарък от каталога (с id) за жена или мъж от зодията. Започни с кратко описание на зодията, после защо тази бутилка ѝ подхожда. Не повтаряй продукт.
${zodiacText ? `Описание на зодията от DrinkBring (ползвай го, не измисляй друго):\n${zodiacText}` : "DrinkBring още не е дал описание на зодията. Ползвай само общоизвестни черти, в едно изречение, и в \"why\" напиши, че чака описанието."}`);
  }
  if (has("double_offer")) {
    parts.push(`СЕДМИЦА 3, ДВОЙНИ ОФЕРТИ (понеделник вино, сряда водка, петък уиски). DrinkBring е избрал бутилките и цената и сам пуска промоцията в сайта. Ти само пишеш поста за комплекта: какво има вътре, за какъв повод е (ъгълът), цената точно както е дадена. "product_id" е id на първата бутилка, ако е в каталога, иначе null.
${inputs.offers.map((o, k) => (o.bottles ? `Оферта ${OFFER_SPIRITS[k]?.label ?? k + 1}: ${o.bottles} | цена: ${o.price || "(без цена)"}` : null)).filter(Boolean).join("\n")}`);
  }
  if (has("cocktail")) parts.push(`КОКТЕЙЛ (петък, седмица 3): избери спирт или ликьор от каталога, дай рецепта с 3 до 5 съставки и стъпки в 2 до 3 изречения.`);
  if (has("video_story")) parts.push(`ВИДЕО ИСТОРИЯ (събота, седмица 3): избери продукт от каталога с интересна история. "caption" е текстът под видеото, "visual" е кратък сценарий в стил „Свежо": бърз монтаж, надписи, бутилката в първите две секунди, до 20 секунди.`);

  parts.push(`КАТАЛОГ В НАЛИЧНОСТ (id | име | категория | цена | бройки), за подаръци, коктейл и видео:\n${catalog.map((p) => `- #${p.id} | ${p.name} | ${p.category ?? ""} | ${priceLine(p)} | ${p.stock_qty ?? "?"}`).join("\n")}`);
  if (edges.length) parts.push(`КЪДЕ СМЕ ПОД ПАЗАРА (добри кандидати за подарък):\n${edges.map((e) => `- ${e.name}: ${e.ourPrice.toFixed(2)} €, средна ${e.marketAvg != null ? e.marketAvg.toFixed(2) + " €" : "?"}`).join("\n")}`);

  parts.push(`ЗАДАЧА
За всеки слот от списъка върни:
- "i": номерът на слота
- "product_id" и "product": избраният продукт (точно име и id), или null
- "caption": готов текст, без хаштагове, без линк, без „Консумирай отговорно"
- "visual": какво показва снимката или видеото, 1 до 2 изречения
- "audience": за кого е
- "why": защо този продукт тук, едно изречение
- "news_index": само за новината
И "lead": две изречения как да мисли собственикът за месеца.

Формат:
{"lead": "...", "slots": [{"i": 1, "product_id": 123, "product": "точно име", "caption": "...", "visual": "...", "audience": "...", "why": "...", "news_index": null}]}`);
  return parts.join("\n\n");
}

const undash = (s: string) => s.replace(/\s*[—–]\s*/g, ", ");

/** First balanced {...} object in the model output, with the usual repairs. */
export function parsePlanJson(text: string, expectedSlots: number): ModelPlan {
  const start = text.indexOf("{");
  if (start < 0) throw new Error("no JSON in model output");
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) throw new Error("unbalanced JSON in model output");
  const raw = text.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1");
  const obj = JSON.parse(raw) as Partial<ModelPlan> & { slots?: Array<Record<string, unknown>> };
  const slots = Array.isArray(obj.slots) ? obj.slots : [];
  if (slots.length === 0 && expectedSlots > 0) throw new Error("plan has no slots");
  const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const clean: ModelSlot[] = slots.slice(0, Math.max(expectedSlots, 1) + 5).map((s, idx) => ({
    i: Number(s.i) || idx + 1,
    product: String(s.product ?? "").trim(),
    product_id: num(s.product_id),
    caption: undash(String(s.caption ?? "")).trim(),
    visual: undash(String(s.visual ?? "")).trim(),
    audience: String(s.audience ?? "").trim(),
    why: undash(String(s.why ?? "")).trim(),
    news_index: num(s.news_index),
  }));
  return { lead: undash(String(obj.lead ?? "")).trim(), slots: clean };
}

/** Caption + product link + the responsibility line, in that order. */
export function finalizeCaption(text: string | null | undefined, link?: string | null): string | null {
  const raw = String(text ?? "").replace(/[\s,—–-]*Консумирай отговорно[.!]?\s*$/i, "");
  const body = undash(raw).replace(/[,\s]+$/, "").trim();
  if (!body) return null;
  return [body, link || null, "Консумирай отговорно."].filter(Boolean).join("\n\n");
}

export type PlanRow = {
  slot_at: string;
  channels: string[];
  kind: PlanSlotKind;
  product_id: number | null;
  product_name: string | null;
  theme: string;
  caption: string | null;
  visual_brief: string | null;
  audience: string | null;
  rationale: string | null;
  status: "planned";
};

/**
 * Turns the calendar + data + the model's answer into slot rows. Pure, so the
 * print script can show the month without a database or a paid call (pass an
 * empty model plan and the skeleton comes out with clear "waiting" notes).
 */
export function assemblePlanRows(cal: MonthCalendar, plan: ModelPlan, ctx: {
  newProducts: PlanProduct[];
  catalog: PlanProduct[];
  news: NewsCandidate[];
  inputs: MonthInputs;
  zodiacText: string | null;
}): PlanRow[] {
  const all = new Map<number, PlanProduct>();
  for (const p of [...ctx.catalog, ...ctx.newProducts]) all.set(p.id, p);
  const byName = new Map([...all.values()].map((p) => [p.name.toLowerCase(), p]));
  const resolve = (s: ModelSlot | undefined): PlanProduct | null =>
    !s ? null : (s.product_id != null && all.get(s.product_id)) || byName.get(s.product.toLowerCase()) || null;

  const rows = new Map<number, PlanRow>();
  for (const seed of cal.seeds) {
    if (seed.type === "repost") continue;
    const m = plan.slots.find((x) => x.i === seed.i);
    const base = { slot_at: seed.slot_at, channels: seed.channels, kind: seed.kind, theme: seed.label, status: "planned" as const };
    let row: PlanRow;
    switch (seed.type) {
      case "new_product": {
        const p = ctx.newProducts[seed.productIndex ?? -1] ?? null;
        row = {
          ...base,
          product_id: p?.id ?? null,
          product_name: p?.name ?? `Нов продукт ${(seed.productIndex ?? 0) + 1}: няма достатъчно нови продукти в наличност`,
          caption: p ? finalizeCaption(m?.caption, p.url) : null,
          visual_brief: "Карусел от трите снимки на продукта от сайта (студио, марка, сцена).",
          audience: m?.audience || null,
          rationale: p ? `Един от седемте най-нови продукта в магазина${p.date_added ? `, добавен ${p.date_added.slice(0, 10)}` : ""}.` : "В магазина няма още нов продукт в наличност за този ден.",
        };
        break;
      }
      case "news": {
        const n = m?.news_index != null ? ctx.news[m.news_index] : null;
        const p = resolve(m);
        row = {
          ...base,
          product_id: p?.id ?? null,
          product_name: n ? `Новина: ${n.title}` : "Новина от света на напитките",
          caption: n ? finalizeCaption(m?.caption, p?.url) : null,
          visual_brief: m?.visual || null,
          audience: m?.audience || null,
          rationale: n ? `Източник: ${n.source}, ${n.url}` : "Няма подходяща новина в дайджеста за последните седмици. Избери новина ръчно.",
        };
        break;
      }
      case "double_offer": {
        const o = ctx.inputs.offers[seed.offerIndex ?? -1];
        const p = resolve(m);
        row = o?.bottles
          ? { ...base, product_id: p?.id ?? null, product_name: `${o.bottles}${o.price ? `, ${o.price}` : ""}`, caption: finalizeCaption(m?.caption, p?.url), visual_brief: m?.visual || "Двете бутилки една до друга, цената ясно отгоре.", audience: m?.audience || null, rationale: m?.why || "Комплект, избран от DrinkBring." }
          : { ...base, product_id: null, product_name: `Оферта ${OFFER_SPIRITS[seed.offerIndex ?? 0]?.label ?? ""}: чака бутилките и цената`, caption: null, visual_brief: null, audience: null, rationale: "Бутилките и цената дават Александра и Адам. Попълни ги в „Какво чака от DrinkBring“ и натисни „Нов план“. Промоцията в сайта DrinkBring я пуска сам." };
        break;
      }
      default: {
        // zodiac gifts, cocktail, video story: the agent picks the product.
        const p = resolve(m);
        row = {
          ...base,
          product_id: p?.id ?? null,
          product_name: p?.name ?? (m?.product || null),
          caption: finalizeCaption(m?.caption, p?.url),
          visual_brief: m?.visual || null,
          audience: m?.audience || (seed.type === "zodiac_woman" ? `жена, зодия ${cal.sign.name}` : seed.type === "zodiac_man" ? `мъж, зодия ${cal.sign.name}` : null),
          rationale: [m?.why, (seed.type === "zodiac_woman" || seed.type === "zodiac_man") && !ctx.zodiacText ? `Описанието на зодия ${cal.sign.name} още не е попълнено от DrinkBring.` : null].filter(Boolean).join(" ") || null,
        };
      }
    }
    rows.set(seed.i, row);
  }
  for (const seed of cal.seeds) {
    if (seed.type !== "repost") continue;
    const orig = seed.repostOf != null ? rows.get(seed.repostOf) : undefined;
    const origSeed = cal.seeds.find((s) => s.i === seed.repostOf);
    rows.set(seed.i, {
      slot_at: seed.slot_at, channels: seed.channels, kind: seed.kind, theme: seed.label, status: "planned",
      product_id: orig?.product_id ?? null,
      product_name: orig?.product_name ?? null,
      caption: orig?.caption ?? null,
      visual_brief: `Същият пост като в ${origSeed?.weekday ?? "оригинала"} (${origSeed?.date ?? ""}), пуснат отново.`,
      audience: orig?.audience ?? null,
      rationale: "По схемата в неделя пак пускаме постовете от понеделник и вторник.",
    });
  }
  return cal.seeds.map((s) => rows.get(s.i)!).filter(Boolean);
}

/** The month's week themes as stored in content_plans.themes. */
export function calendarThemes(cal: MonthCalendar, inputs: MonthInputs): Array<{ week: number; theme: string; why: string }> {
  return cal.weeks.map((w) => ({
    week: w.week,
    theme: w.title,
    why: !w.defined && inputs.week4_note ? `Бележка от DrinkBring: ${inputs.week4_note}` : w.description,
  }));
}

/* ------------------------------------------------------------------ I/O */

export type GeneratePlanResult = {
  ok: boolean;
  planId: number | null;
  month: string;
  slots: number;
  productsConsidered: number;
  error?: string;
};

const NEWS_CATEGORIES = new Set(["Продукти и брандове", "Пазар и тенденции"]);
const NEWS_WORDS = /(distill|winer|whisk|gin|rum|tequila|cognac|vodka|wine|champagne|cocktail|launch|release|дестил|винар|уиск|джин|ром|текил|коняк|водк|вино|шампан|коктейл|нов продукт)/i;

/** Drinks-world news from recent daily digests (no extra fetch, no extra cost). */
async function loadNewsCandidates(sb: NonNullable<ReturnType<typeof getSupabaseAdminClient>>): Promise<NewsCandidate[]> {
  const { data } = await sb.from("news_digests").select("items, digest_date").order("digest_date", { ascending: false }).limit(30);
  const seen = new Set<string>();
  const out: NewsCandidate[] = [];
  for (const d of (data ?? []) as Array<{ items: unknown }>) {
    for (const it of (Array.isArray(d.items) ? d.items : []) as Array<Record<string, unknown>>) {
      const url = String(it.url ?? "");
      const title = String(it.title_bg ?? "");
      const summary = String(it.summary_bg ?? "");
      if (!url || seen.has(url)) continue;
      if (!NEWS_CATEGORIES.has(String(it.category ?? "")) && !NEWS_WORDS.test(title + " " + summary)) continue;
      seen.add(url);
      out.push({ title, summary: summary.slice(0, 300), source: String(it.source ?? ""), url });
      if (out.length >= 12) return out;
    }
  }
  return out;
}

function toPlanProduct(r: Record<string, unknown>): PlanProduct {
  return {
    id: Number(r.id), name: String(r.name ?? ""), url: (r.url as string) ?? null, category: (r.category as string) ?? null,
    price: r.price != null ? Number(r.price) : null,
    discount_price: r.discount_price != null ? Number(r.discount_price) : null,
    stock_qty: r.stock_qty != null ? Number(r.stock_qty) : null,
    image: (r.image as string) ?? null,
  };
}

export async function generateContentPlan(month: string): Promise<GeneratePlanResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: "SUPABASE_SERVICE_ROLE_KEY not configured" };
  const cal = buildCalendar(month);
  const monthEnd = shiftMonth(month, 1); // exclusive
  // Recent-product window (client rule 2026-10-28): the plan only picks
  // products changed in the window or in stock (src/lib/product-window.ts).
  const windowMonths = await getProductWindowMonths();
  const recent = (r: Record<string, unknown>) =>
    isRecentProduct(r as ProductRecency, { months: windowMonths });

  // Week 1: the newest products in the shop (CloudCart ids grow with creation),
  // in stock, with a photo, added before the month ends.
  const { data: newRows, error: newErr } = await sb
    .from("products")
    .select("id, name, url, category, price, discount_price, stock_qty, image, description, approved_text, cloudcart_id, date_added:cloudcart_raw->>date_added, date_modified:cloudcart_raw->>date_modified")
    .eq("availability", "InStock")
    .not("cloudcart_id", "is", null)
    .order("cloudcart_id", { ascending: false })
    .limit(40);
  if (newErr) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: newErr.message };
  const newProducts: PlanProduct[] = ((newRows ?? []) as Array<Record<string, unknown>>)
    .filter((r) => r.image && (!r.date_added || String(r.date_added).slice(0, 10) < monthEnd) && (r.stock_qty == null || Number(r.stock_qty) > 0) && recent(r))
    .slice(0, NEW_PRODUCTS_PER_MONTH)
    .map((r) => ({ ...toPlanProduct(r), excerpt: descriptionExcerpt((r.approved_text as string) || (r.description as string)), date_added: (r.date_added as string) ?? null }));
  const newIds = new Set(newProducts.map((p) => p.id));

  // Catalog for gifts, cocktail and video: in stock, most stock first.
  const { data: prodRows, error: prodErr } = await sb
    .from("products")
    .select(`id, name, url, category, price, discount_price, stock_qty, image, availability, ${PRODUCT_DATE_SELECT}`)
    .eq("availability", "InStock")
    .not("price", "is", null)
    .order("stock_qty", { ascending: false, nullsFirst: false })
    .limit(400);
  if (prodErr) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: prodErr.message };
  const catalog: PlanProduct[] = ((prodRows ?? []) as unknown as Array<Record<string, unknown>>)
    .filter(recent)
    .map(toPlanProduct)
    .filter((p) => p.name && !newIds.has(p.id) && (p.stock_qty == null || p.stock_qty > 0))
    .slice(0, 200);

  let edges: PriceEdge[] = [];
  try {
    const cp = await getCompetitorPriceData({ limit: 80 });
    edges = cp.rows
      .filter((r) => r.ourPrice != null && r.marketAvg != null && r.ourPrice <= (r.marketAvg as number))
      .slice(0, 20)
      .map((r) => ({ name: r.productName, ourPrice: r.ourPrice as number, marketAvg: r.marketAvg, rank: r.ourRank, shops: r.totalShops }));
  } catch (e) {
    console.error("content plan: competitor data unavailable:", (e as Error).message);
  }

  const news = await loadNewsCandidates(sb).catch(() => [] as NewsCandidate[]);
  const inputs = normalizeMonthInputs(await getSetting(monthInputsKey(month)));
  const zodiacTexts = (await getSetting<ZodiacTexts>(zodiacSettingKey)) ?? {};
  const zodiacText = zodiacTexts[cal.sign.key]?.trim() || null;

  // Slots already turned into drafts stay as they are; we do not plan them again.
  const { data: existing } = await sb.from("content_plans").select("id").eq("month", month).maybeSingle();
  const draftedAt = new Set<string>();
  if (existing) {
    const { data: drafted } = await sb.from("content_plan_slots").select("slot_at").eq("plan_id", (existing as { id: number }).id).neq("status", "planned");
    for (const r of (drafted ?? []) as Array<{ slot_at: string }>) draftedAt.add(new Date(r.slot_at).toISOString());
  }

  const ctx = { newProducts, catalog, news, inputs, zodiacText };
  const seeds = modelSeeds(cal, ctx);
  const text = await callClaude({
    system: planSystemPrompt(),
    user: planUserPrompt({ cal, seeds, events: seasonalEvents(month), newProducts, catalog, news, zodiacText, inputs, edges }),
    model: PLAN_MODEL,
    maxTokens: 9000,
  });
  let plan: ModelPlan;
  try {
    plan = parsePlanJson(text, seeds.length);
  } catch (e) {
    return { ok: false, planId: null, month, slots: 0, productsConsidered: catalog.length + newProducts.length, error: `plan JSON: ${(e as Error).message}` };
  }

  const { data: planRow, error: planErr } = await sb
    .from("content_plans")
    .upsert({ month, status: "draft", lead: plan.lead, themes: calendarThemes(cal, inputs), model: PLAN_MODEL } as never, { onConflict: "month" })
    .select("id")
    .single();
  if (planErr || !planRow) return { ok: false, planId: null, month, slots: 0, productsConsidered: catalog.length, error: planErr?.message ?? "plan upsert failed" };
  const planId = Number((planRow as { id: number }).id);
  await sb.from("content_plan_slots").delete().eq("plan_id", planId).eq("status", "planned");

  const rows = assemblePlanRows(cal, plan, ctx)
    .filter((r) => !draftedAt.has(new Date(r.slot_at).toISOString()))
    .map((r) => ({ ...r, plan_id: planId }));
  const { error: slotErr } = await sb.from("content_plan_slots").insert(rows as never);
  if (slotErr) return { ok: false, planId, month, slots: 0, productsConsidered: catalog.length, error: slotErr.message };
  return { ok: true, planId, month, slots: rows.length, productsConsidered: catalog.length + newProducts.length };
}

export async function getContentPlan(month: string): Promise<ContentPlan | null> {
  const sb = await getSupabaseServerClient().catch(() => null);
  if (!sb) return null;
  const { data: plan } = await sb.from("content_plans").select("id, month, status, lead, themes, model, created_at").eq("month", month).maybeSingle();
  if (!plan) return null;
  const { data: slots } = await sb
    .from("content_plan_slots")
    .select("id, plan_id, slot_at, channels, kind, product_id, product_name, theme, caption, visual_brief, audience, rationale, status, post_id")
    .eq("plan_id", (plan as { id: number }).id)
    .order("slot_at", { ascending: true });
  return { ...(plan as Omit<ContentPlan, "slots">), slots: (slots ?? []) as PlanSlot[] };
}

export async function listPlanMonths(limit = 12): Promise<string[]> {
  const sb = await getSupabaseServerClient().catch(() => null);
  if (!sb) return [];
  const { data } = await sb.from("content_plans").select("month").order("month", { ascending: false }).limit(limit);
  return ((data ?? []) as Array<{ month: string }>).map((r) => r.month);
}
