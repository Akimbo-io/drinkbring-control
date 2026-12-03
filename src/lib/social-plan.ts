/**
 * Monthly social content plan (contract Приложение 1, A.3.1) in Frina's
 * template (2026-09): week 1 the seven newest products plus a drinks-news
 * post, week 2 gift ideas for the month's zodiac sign (woman/man alternating,
 * Sunday reposts), week 3 two-bottle deals, a cocktail and a story video.
 * The template itself (days, times, zodiac) is pure and lives in
 * social-plan-template.ts; this file is the model call and the I/O.
 *
 * One Claude call per month writes slots from the live catalog, the saved
 * zodiac description and the retail calendar. Complete two-bottle offers are
 * included from the monthly inputs; an incomplete one stays out until
 * DrinkBring provides both bottles and the price.
 *
 * The operator approves slots one by one; an approved slot becomes a
 * social_posts draft in the existing queue, so publishing keeps its single
 * approval gate.
 *
 * Pure helpers are unit tested in scripts/_social-plan.test.mts and
 * scripts/_social-plan-template.test.mts.
 */
import { callClaude, DEFAULT_MODEL } from "@/lib/anthropic";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getCompetitorPriceData } from "@/lib/competitors";
import { getSetting } from "@/lib/app-settings";
import { monthInputsKey, normalizeMonthInputs, zodiacSettingKey, type MonthInputs, type ZodiacTexts } from "@/lib/social-calendar";
import {
  monthSlots,
  zodiacForMonth,
  ZODIAC_DEFAULT_NOTES,
  type PlanSlotKind,
  type SlotSeed,
  type ZodiacKey,
} from "@/lib/social-plan-template";

export {
  monthSlots,
  sofiaToIso,
  slotTemplate,
  zodiacForMonth,
  zodiacSign,
  ZODIAC,
  ZODIAC_DEFAULT_NOTES,
  TEMPLATE_LABEL,
  WEEK_TITLE,
} from "@/lib/social-plan-template";
export type { PlanSlotKind, SlotSeed, SlotTemplate, Zodiac, ZodiacKey } from "@/lib/social-plan-template";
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
  category: string | null;
  price: number | null;
  discount_price: number | null;
  stock_qty: number | null;
  image: string | null;
};

export type PriceEdge = { name: string; ourPrice: number; marketAvg: number | null; rank: number; shops: number };

export type ModelSlot = {
  i: number;
  product: string;
  product_id: number | null;
  theme: string;
  caption: string;
  visual: string;
  audience: string;
  why: string;
  channels?: string[];
};

export type ModelPlan = {
  lead: string;
  themes: Array<{ week: number; theme: string; why: string }>;
  slots: ModelSlot[];
};

export const PLAN_MODEL = DEFAULT_MODEL;

export function planSystemPrompt(): string {
  return `Ти планираш съдържанието за социалните мрежи на DrinkBring, онлайн магазин за премиум напитки в България (Facebook, Instagram, TikTok).

Тон: образователен, продукт плюс история плюс начин на консумация. Пиши на естествен говорим български, кратки изречения, без жаргон, без емоджи, без тирета (—). Никакви празни рекламни думи (съвършен, легенда, магия, страст).

Правила за алкохол: не свързвай напитката с успех, секс или шофиране, не показвай хора под 25, всяка публикация завършва с „Консумирай отговорно". Не използвай думата „алкохол" в текстовете, казвай „напитка", „уиски", „вино" и т.н.

Цени се пишат така: „9,20 € / 17,99 лв." (евро първо, запетая, лв. с точка; лв. = евро × 1,95583, не × 2). Не измисляй продукти: в обикновените слотове използвай САМО продуктите от списъка и точното им име; за двойна оферта използвай точно подадените бутилки и цена. Предпочитай продукти с наличност над 3 броя. Не повтаряй продукт в един месец, освен ако е тема на седмицата.

Отговаряй САМО с валиден JSON без markdown ограждане.`;
}

export type PlanPromptArgs = {
  month: string;
  seeds: SlotSeed[];
  events: ReturnType<typeof seasonalEvents>;
  products: PlanProduct[];
  edges: PriceEdge[];
  /** The newest in-stock products, newest first: week 1 shows them one a day. */
  newest: PlanProduct[];
  zodiac: { name: string; notes: string };
  /** Recent drinks-news headlines the news post may pick from. */
  news: string[];
  /** Monthly team inputs: complete offers are written by the model. */
  offers?: MonthInputs["offers"];
};

const DEAL_OFFER_INDEX: Record<NonNullable<SlotSeed["deal"]>, number> = {
  "вино": 0,
  "водка": 1,
  "уиски": 2,
};

/** Indexes (into seeds) the model writes; incomplete offers remain waiting. */
export function modelSlotIndexes(seeds: SlotSeed[], offers: MonthInputs["offers"] = []): number[] {
  return seeds
    .map((s, i) => {
      if (s.template === "repost") return -1;
      if (s.template === "bundle_deal") {
        const offer = s.deal ? offers[DEAL_OFFER_INDEX[s.deal]] : undefined;
        return offer?.bottles?.trim() && offer.price?.trim() ? i : -1;
      }
      return i;
    })
    .filter((i) => i >= 0);
}
export function planUserPrompt(args: PlanPromptArgs): string {
  const { month, seeds, events, products, edges, newest, zodiac, news, offers = [] } = args;
  let newIdx = 0;
  const slotLines = modelSlotIndexes(seeds, offers).map((i) => {
    const s = seeds[i];
    const d = new Date(s.slot_at);
    const day = d.toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", day: "numeric", month: "long" });
    let what: string;
    switch (s.template) {
      case "new_product": {
        const p = newest[newIdx++];
        what = p
          ? `НОВ ПРОДУКТ: #${p.id} ${p.name}. Представи го (трите снимки от сайта, кратко описание, линк). product_id остава ${p.id}.`
          : "НОВ ПРОДУКТ: избери най-новия продукт от списъка, който още не е ползван този месец.";
        break;
      }
      case "news":
        what = "НОВИНА ОТ СВЕТА НА НАПИТКИТЕ: дестилерия, изба, нов продукт или коктейл. Избери една от новините по-долу или подходящ повод от месеца. Продуктът е по избор, само ако е свързан с новината.";
        break;
      case "bundle_deal": {
        const offer = s.deal ? offers[DEAL_OFFER_INDEX[s.deal]] : undefined;
        what = offer
          ? "ДВОЙНА ОФЕРТА " + s.deal + ": използвай точно тези бутилки: " + offer.bottles + ". Точна цена на комплекта: " + offer.price + ". Не добавяй отстъпка, срок или условие, които не са подадени."
          : "ДВОЙНА ОФЕРТА " + (s.deal ?? "") + ": няма пълни данни, не генерирай.";
        break;
      }
      case "zodiac_gift":
        what = `ПОДАРЪК ПО ЗОДИЯ ${zodiac.name.toUpperCase()} за ${s.gender === "жена" ? "ЖЕНА" : "МЪЖ"}: за рожден ден или юбилей. Избери продукт според вкусовете на зодията, с линк.`;
        break;
      case "cocktail":
        what = "КОКТЕЙЛ: интересен коктейл с 2 до 3 продукта от списъка, със съставки и мерки. product_id е основната бутилка; спомени и другите бутилки по точното им име.";
        break;
      case "story_video":
        what = "ВИДЕО ИСТОРИЯ (Reel): продукт с история за разказване (марка, произход, майстор). Текстът е кратък увод към видеото.";
        break;
      default:
        what = s.template;
    }
    return `${i + 1}. ${s.dayLabel} ${day}, седмица ${s.week}, ${s.kind === "video" ? "ВИДЕО" : "СНИМКА"}: ${what}`;
  });
  const productLines = products.map((p) => {
    const price = p.discount_price ?? p.price;
    return `- #${p.id} | ${p.name} | ${p.category ?? ""} | ${price != null ? price.toFixed(2) + " €" : "?"}${p.discount_price != null ? " (промо)" : ""} | наличност ${p.stock_qty ?? "?"}`;
  });
  const edgeLines = edges.map((e) => `- ${e.name}: наша цена ${e.ourPrice.toFixed(2)} €, средна на пазара ${e.marketAvg != null ? e.marketAvg.toFixed(2) + " €" : "?"}, място ${e.rank} от ${e.shops}`);
  return `Месец: ${monthLabelBg(month)}.

СТРУКТУРА НА МЕСЕЦА (зададена от клиента, не я променяй):
- седмица 1: най-новите продукти, по един на ден, плюс една новина от света на напитките
- седмица 2: идеи за подарък за родените под знака ${zodiac.name}: жена и мъж през ден; в неделя се повтарят понеделник и вторник (това го прави кодът)
- седмица 3: двойни оферти с подадени бутилки и цена, коктейл в петък, видео история в събота

ЗОДИЯ НА МЕСЕЦА: ${zodiac.name}. Предпочитани аромати и вкусове: ${zodiac.notes}

ПОВОДИ ПРЕЗ МЕСЕЦА (ден, повод, ъгъл):
${events.map((e) => `- ${e.day} ${monthLabelBg(month).split(" ")[0]}: ${e.name}. ${e.angle}`).join("\n") || "- няма специални поводи"}

НОВИНИ ОТ ПОСЛЕДНИТЕ ДНИ (за поста „новина“):
${news.map((n) => `- ${n}`).join("\n") || "- няма събрани новини; използвай повод от месеца"}

СЛОТОВЕ ЗА ЗАПЪЛВАНЕ (върни точно тези номера):
${slotLines.join("\n")}

ПРОДУКТИ В НАЛИЧНОСТ (id | име | категория | цена | бройки):
${productLines.join("\n")}

${edgeLines.length ? `КЪДЕ СМЕ ПОД ПАЗАРА (добри за акцент върху цената):\n${edgeLines.join("\n")}\n` : ""}
ЗАДАЧА
1. За всяка седмица напиши тема с едно изречение защо (седмица 1: новите продукти; 2: подаръци по зодия; 3: оферти, коктейли и истории).
За двойна оферта използвай само подадените бутилки и точната цена; в "product" сложи точно подаденото име на комплекта, а в "product_id" сложи null. Не измисляй отстъпка, срок или условие.
2. За всеки останал слот избери ЕДИН продукт от списъка (с точното име и id; при „нов продукт“ използвай зададения), напиши:
   - "theme": темата на седмицата
   - "caption": готов текст за публикацията, 2 до 4 изречения плюс „Консумирай отговорно“, без хаштагове
   - "visual": какво показва снимката или видеото, едно до две изречения (за видео: стил „Свежо“: бърз монтаж, надписи, бутилката в първите две секунди)
   - "audience": за кого е (напр. „подарък за жена, зодия Везни“, „домашни коктейли, 25 до 35“)
   - "why": защо този продукт в този слот, едно изречение (наличност, цена спрямо пазара, повод, зодия)
3. "lead": две изречения как да мисли собственикът за месеца.

Формат:
{"lead": "...", "themes": [{"week": 1, "theme": "...", "why": "..."}], "slots": [{"i": 1, "product": "точно име", "product_id": 123, "theme": "...", "caption": "...", "visual": "...", "audience": "...", "why": "..."}]}`;
}

const BGN_PER_EUR = 1.95583;
// A number is either space-grouped thousands („1 250") or plain digits.
const PRICE_NUM = String.raw`\d{1,3}(?:[ \u00a0]\d{3})+|\d+`;
const EUR_BGN_PAIR = new RegExp(
  String.raw`(${PRICE_NUM})(,\d{1,2})?\s*€\s*\/\s*(${PRICE_NUM})(,\d{1,2})?\s*лв\.?`,
  "g",
);

const priceValue = (int: string, dec?: string) =>
  Number(int.replace(/[ \u00a0]/g, "") + (dec ? "." + dec.slice(1) : ""));
const formatBgn = (eur: number) =>
  (Math.round(eur * BGN_PER_EUR * 100) / 100).toFixed(2).replace(".", ",");

/**
 * Rewrites every „X € / Y лв." so Y is X at the fixed rate. The model writes
 * the leva half itself and rounds the rate to 2 (45 € became „90,00 лв.",
 * correct is 88,01), so the euro price, which comes from the catalog, is kept
 * and the leva price is always computed here.
 *
 * A pair is only touched when the model's leva figure is a plausible
 * conversion of the euro figure (ratio 1.85 to 2.1). That also settles
 * „Walker 18 104,90 € / 209,80 лв.": read as 18 104,90 the ratio is absurd,
 * read as 104,90 it fits, so only the 104,90 is treated as the price.
 * Anything that fits neither reading is left exactly as written.
 */
export function fixLevaPrices(text: string): string {
  return text.replace(
    EUR_BGN_PAIR,
    (match: string, int: string, dec: string | undefined, bInt: string, bDec: string | undefined) => {
      const shown = priceValue(bInt, bDec);
      const fits = (eur: number) => eur > 0 && shown / eur >= 1.85 && shown / eur <= 2.1;
      const full = priceValue(int, dec);
      if (fits(full)) return `${int}${dec ?? ""} € / ${formatBgn(full)} лв.`;
      const groups = int.split(/[ \u00a0]/);
      if (groups.length > 1) {
        const last = groups[groups.length - 1];
        const tail = priceValue(last, dec);
        if (fits(tail)) {
          return `${int.slice(0, int.length - last.length)}${last}${dec ?? ""} € / ${formatBgn(tail)} лв.`;
        }
      }
      return match;
    },
  );
}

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
  const obj = JSON.parse(raw) as Partial<ModelPlan>;
  const slots = Array.isArray(obj.slots) ? obj.slots : [];
  if (slots.length === 0) throw new Error("plan has no slots");
  const clean: ModelSlot[] = slots.slice(0, expectedSlots).map((s, idx) => ({
    i: Number(s.i) || idx + 1,
    product: String(s.product ?? "").trim(),
    product_id: s.product_id != null && Number.isFinite(Number(s.product_id)) ? Number(s.product_id) : null,
    theme: String(s.theme ?? "").trim(),
    caption: fixLevaPrices(String(s.caption ?? "").replace(/\s*[—–]\s*/g, ", ").trim()),
    visual: String(s.visual ?? "").trim(),
    audience: String(s.audience ?? "").trim(),
    why: String(s.why ?? "").trim(),
  }));
  return {
    lead: String(obj.lead ?? "").replace(/\s*[—–]\s*/g, ", ").trim(),
    themes: Array.isArray(obj.themes)
      ? obj.themes.map((t) => ({ week: Number(t.week) || 0, theme: String(t.theme ?? "").trim(), why: String(t.why ?? "").trim() }))
      : [],
    slots: clean,
  };
}

/** Channels a slot goes to, by kind: photos to FB + IG, videos everywhere. */
export function channelsForKind(kind: PlanSlotKind): string[] {
  return kind === "video" ? ["instagram", "tiktok", "facebook"] : ["facebook", "instagram"];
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

export async function generateContentPlan(month: string): Promise<GeneratePlanResult> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: "SUPABASE_SERVICE_ROLE_KEY not configured" };

  // In-stock catalog with real prices. Wide net, then trimmed to what fits a
  // prompt: the most expensive and the cheapest 40 per category are noise, the
  // middle sells.
  const { data: prodRows, error: prodErr } = await sb
    .from("products")
    .select("id, name, category, price, discount_price, stock_qty, image, availability, cloudcart_id")
    .eq("availability", "InStock")
    .not("price", "is", null)
    .order("stock_qty", { ascending: false, nullsFirst: false })
    .limit(400);
  if (prodErr) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: prodErr.message };
  const all: Array<PlanProduct & { cloudcart_id: number | null }> = ((prodRows ?? []) as Array<Record<string, unknown>>)
    .map((r) => ({
      id: Number(r.id), name: String(r.name ?? ""), category: (r.category as string) ?? null,
      price: r.price != null ? Number(r.price) : null,
      discount_price: r.discount_price != null ? Number(r.discount_price) : null,
      stock_qty: r.stock_qty != null ? Number(r.stock_qty) : null,
      image: (r.image as string) ?? null,
      cloudcart_id: r.cloudcart_id != null ? Number(r.cloudcart_id) : null,
    }))
    .filter((p) => p.name && (p.stock_qty == null || p.stock_qty > 0));
  // Week 1 = the newest products: the shop's ids grow with time, so the
  // highest CloudCart ids are the latest additions.
  const newest: PlanProduct[] = [...all]
    .filter((p) => p.cloudcart_id != null)
    .sort((a, b) => (b.cloudcart_id as number) - (a.cloudcart_id as number))
    .slice(0, 7);
  const newestIds = new Set(newest.map((p) => p.id));
  const products: PlanProduct[] = [...newest, ...all.filter((p) => !newestIds.has(p.id)).slice(0, 220 - newest.length)];

  const zodiac = zodiacForMonth(month);
  const [storedNotes, zodiacTexts, rawInputs] = await Promise.all([
    getSetting<Partial<Record<ZodiacKey, string>>>("zodiac_notes"),
    getSetting<ZodiacTexts>(zodiacSettingKey),
    getSetting(monthInputsKey(month)),
  ]);
  const inputs = normalizeMonthInputs(rawInputs);
  const zodiacNotes = zodiacTexts?.[zodiac.key]?.trim() || storedNotes?.[zodiac.key]?.trim() || ZODIAC_DEFAULT_NOTES[zodiac.key];
  let news: string[] = [];
  try {
    const { data: digest } = await sb
      .from("news_digests")
      .select("items")
      .order("digest_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    const items = (digest as { items?: Array<{ title_bg?: string; source?: string }> } | null)?.items ?? [];
    news = items
      .map((i) => `${i.title_bg ?? ""}${i.source ? ` (${i.source})` : ""}`)
      .filter((t) => t.trim())
      .slice(0, 8);
  } catch (e) {
    console.error("content plan: news digest unavailable:", (e as Error).message);
  }

  let edges: PriceEdge[] = [];
  try {
    const cp = await getCompetitorPriceData({ limit: 80 });
    edges = cp.rows
      .filter((r) => r.ourPrice != null && r.marketAvg != null && r.ourPrice <= (r.marketAvg as number))
      .slice(0, 25)
      .map((r) => ({ name: r.productName, ourPrice: r.ourPrice as number, marketAvg: r.marketAvg, rank: r.ourRank, shops: r.totalShops }));
  } catch (e) {
    console.error("content plan: competitor data unavailable:", (e as Error).message);
  }

  const seeds = monthSlots(month);
  const events = seasonalEvents(month);
  const text = await callClaude({
    system: planSystemPrompt(),
    user: planUserPrompt({ month, seeds, events, products, edges, newest, zodiac: { name: zodiac.name, notes: zodiacNotes }, news, offers: inputs.offers }),
    model: PLAN_MODEL,
    maxTokens: 6000,
  });
  let plan: ModelPlan;
  try {
    plan = parsePlanJson(text, seeds.length);
  } catch (e) {
    return { ok: false, planId: null, month, slots: 0, productsConsidered: products.length, error: `plan JSON: ${(e as Error).message}` };
  }

  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map(products.map((p) => [p.name.toLowerCase(), p]));
  const resolve = (s: ModelSlot): PlanProduct | null =>
    (s.product_id != null && byId.get(s.product_id)) || byName.get(s.product.toLowerCase()) || null;
  const requiredSlots = modelSlotIndexes(seeds, inputs.offers).map((i) => i + 1);
  const requiredSet = new Set(requiredSlots);
  const returnedSlots = plan.slots.map((s) => s.i);
  const missingSlots = requiredSlots.filter((i) => !returnedSlots.includes(i));
  const invalidSlotSet =
    returnedSlots.length !== requiredSlots.length ||
    new Set(returnedSlots).size !== returnedSlots.length ||
    returnedSlots.some((i) => !requiredSet.has(i));
  const incompleteSlots = requiredSlots.filter((i) => {
    const item = plan.slots.find((s) => s.i === i);
    const seed = seeds[i - 1];
    if (!item || !seed || !item.caption.trim()) return true;
    if (seed.template === "bundle_deal") {
      const offer = seed.deal ? inputs.offers[DEAL_OFFER_INDEX[seed.deal]] : undefined;
      return !offer || !item.caption.includes(offer.bottles) || !item.caption.includes(fixLevaPrices(offer.price));
    }
    if (seed.template === "new_product" || seed.template === "news") return false;
    return !resolve(item);
  });
  if (invalidSlotSet || missingSlots.length || incompleteSlots.length) {
    const affected = [...new Set([...missingSlots, ...incompleteSlots])];
    return { ok: false, planId: null, month, slots: 0, productsConsidered: products.length, error: "AI response is incomplete or invalid for slots: " + affected.join(", ") };
  }

  // Replace the month's plan (a regenerate is a fresh plan; drafted slots keep their posts).
  const { data: planRow, error: planErr } = await sb
    .from("content_plans")
    .upsert({ month, status: "draft", lead: plan.lead, themes: plan.themes, model: PLAN_MODEL } as never, { onConflict: "month" })
    .select("id")
    .single();
  if (planErr || !planRow) return { ok: false, planId: null, month, slots: 0, productsConsidered: products.length, error: planErr?.message ?? "plan upsert failed" };
  const planId = Number((planRow as { id: number }).id);
  await sb.from("content_plan_slots").delete().eq("plan_id", planId).eq("status", "planned");

  type SlotRow = {
    plan_id: number; slot_at: string; channels: string[]; kind: PlanSlotKind;
    product_id: number | null; product_name: string | null; theme: string | null; caption: string | null;
    visual_brief: string | null; audience: string | null; rationale: string | null; status: "planned";
  };
  const rows: SlotRow[] = [];
  seeds.forEach((seed, idx) => {
    const base = { plan_id: planId, slot_at: seed.slot_at, channels: channelsForKind(seed.kind), kind: seed.kind, status: "planned" as const };
    if (seed.template === "bundle_deal") {
      const offer = seed.deal ? inputs.offers[DEAL_OFFER_INDEX[seed.deal]] : undefined;
      if (!offer?.bottles || !offer.price) return;
      const s = plan.slots.find((x) => x.i === idx + 1);
      rows.push({
        ...base,
        product_id: null,
        product_name: offer.bottles,
        theme: s?.theme ?? ("Двойна оферта: " + seed.deal),
        caption: s?.caption ?? null,
        visual_brief: s?.visual ?? "Двете подадени бутилки една до друга.",
        audience: s?.audience ?? null,
        rationale: (s?.why ?? "Офертата е подадена от екипа.") + " Точна цена: " + offer.price + ".",
      });
      return;
    }
    if (seed.template === "repost" && seed.repostOf != null) {
      const src = rows[seed.repostOf];
      rows.push({
        ...base,
        product_id: src?.product_id ?? null,
        product_name: src?.product_name ?? null,
        theme: src?.theme ?? null,
        caption: src?.caption ?? null,
        visual_brief: src?.visual_brief ?? null,
        audience: src?.audience ?? null,
        rationale: `Повторение на публикацията от ${seeds[seed.repostOf].dayLabel}.`,
      });
      return;
    }
    const s = plan.slots.find((x) => x.i === idx + 1);
    const p = s ? resolve(s) : null;
    // A "new product" slot keeps the product the code assigned, whatever the model wrote.
    const fixed =
      seed.template === "new_product"
        ? newest[seeds.slice(0, idx).filter((x) => x.template === "new_product").length]
        : undefined;
    rows.push({
      ...base,
      product_id: fixed?.id ?? p?.id ?? null,
      product_name: fixed?.name ?? p?.name ?? s?.product ?? null,
      theme: s?.theme ?? null,
      caption: s?.caption ?? null,
      visual_brief: s?.visual ?? null,
      audience: s?.audience ?? (seed.template === "zodiac_gift" ? `подарък за ${seed.gender}, зодия ${zodiac.name}` : null),
      rationale: s?.why ?? null,
    });
  });
  const { error: slotErr } = await sb.from("content_plan_slots").insert(rows as never);
  if (slotErr) return { ok: false, planId, month, slots: 0, productsConsidered: products.length, error: slotErr.message };
  return { ok: true, planId, month, slots: rows.length, productsConsidered: products.length };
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
