/**
 * Monthly social content plan (contract Приложение 1, A.3.1).
 *
 * One Claude call per month turns the live catalog (what is in stock, at what
 * price, which products are under the market) plus the Bulgarian retail
 * calendar into a list of recommended posts: two a week, Monday photo and
 * Thursday video, each with a product, a ready caption, a visual brief, an
 * audience and the reason. The operator approves slots one by one; an
 * approved slot becomes a social_posts draft in the existing queue, so
 * publishing keeps its single approval gate.
 *
 * Pure helpers (month slots, seasonal events, JSON parsing) are exported and
 * unit tested in scripts/_social-plan.test.mts; I/O lives in the two async
 * functions at the bottom.
 */
import { callClaude, DEFAULT_MODEL } from "@/lib/anthropic";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getCompetitorPriceData } from "@/lib/competitors";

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

/** Sofia wall-clock -> ISO instant. Europe/Sofia is UTC+3 in summer, UTC+2 in winter. */
export function sofiaToIso(y: number, m: number, d: number, hour: number): string {
  // last Sunday of March 01:00 UTC .. last Sunday of October 01:00 UTC is summer time
  const lastSunday = (mo: number) => { const x = new Date(Date.UTC(y, mo, 0)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x; };
  const t = Date.UTC(y, m - 1, d, hour);
  const summer = t >= lastSunday(3).getTime() + 3600e3 && t < lastSunday(10).getTime() + 3600e3;
  return new Date(t - (summer ? 3 : 2) * 3600e3).toISOString();
}

export type SlotSeed = { slot_at: string; kind: PlanSlotKind; week: number; dayLabel: string };

/**
 * The cadence Frina asked for: a photo post every Monday at 19:00 and a video
 * (Reel) every Thursday at 19:00, Sofia time. Weeks are numbered from the
 * first Monday that falls in the month.
 */
export function monthSlots(month: string): SlotSeed[] {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: SlotSeed[] = [];
  let week = 0;
  for (let d = 1; d <= days; d++) {
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 1 = Monday, 4 = Thursday
    if (dow === 1) week++;
    if (dow === 1) out.push({ slot_at: sofiaToIso(y, m, d, 19), kind: "photo", week: Math.max(1, week), dayLabel: "понеделник" });
    if (dow === 4) out.push({ slot_at: sofiaToIso(y, m, d, 19), kind: "video", week: Math.max(1, week), dayLabel: "четвъртък" });
  }
  return out;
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

Цени се пишат така: „9,20 € / 18,00 лв." (евро първо, запетая, лв. с точка). Не измисляй продукти: използвай САМО продуктите от подадения списък и точното им име. Предпочитай продукти с наличност над 3 броя. Не повтаряй продукт в един месец, освен ако е тема на седмицата.

Отговаряй САМО с валиден JSON без markdown ограждане.`;
}

export function planUserPrompt(args: {
  month: string;
  seeds: SlotSeed[];
  events: ReturnType<typeof seasonalEvents>;
  products: PlanProduct[];
  edges: PriceEdge[];
}): string {
  const { month, seeds, events, products, edges } = args;
  const slotLines = seeds.map((s, i) => {
    const d = new Date(s.slot_at);
    const day = d.toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", day: "numeric", month: "long" });
    return `${i + 1}. ${s.dayLabel} ${day}, седмица ${s.week}, ${s.kind === "photo" ? "СНИМКА (Facebook + Instagram)" : "ВИДЕО Reel (Instagram + TikTok + Facebook)"}`;
  });
  const productLines = products.map((p) => {
    const price = p.discount_price ?? p.price;
    return `- #${p.id} | ${p.name} | ${p.category ?? ""} | ${price != null ? price.toFixed(2) + " €" : "?"}${p.discount_price != null ? " (промо)" : ""} | наличност ${p.stock_qty ?? "?"}`;
  });
  const edgeLines = edges.map((e) => `- ${e.name}: наша цена ${e.ourPrice.toFixed(2)} €, средна на пазара ${e.marketAvg != null ? e.marketAvg.toFixed(2) + " €" : "?"}, място ${e.rank} от ${e.shops}`);
  return `Месец: ${monthLabelBg(month)}.

ПОВОДИ ПРЕЗ МЕСЕЦА (ден, повод, ъгъл):
${events.map((e) => `- ${e.day} ${monthLabelBg(month).split(" ")[0]}: ${e.name}. ${e.angle}`).join("\n") || "- няма специални поводи"}

СЛОТОВЕ ЗА ЗАПЪЛВАНЕ (точно толкова, в този ред):
${slotLines.join("\n")}

ПРОДУКТИ В НАЛИЧНОСТ (id | име | категория | цена | бройки):
${productLines.join("\n")}

${edgeLines.length ? `КЪДЕ СМЕ ПОД ПАЗАРА (добри за оферта или за акцент върху цената):\n${edgeLines.join("\n")}\n` : ""}
ЗАДАЧА
1. Раздели месеца на седмични теми (една тема на седмица), водени от поводите и сезона.
2. За всеки слот избери ЕДИН продукт от списъка (с точното име и id), напиши:
   - "theme": темата на седмицата
   - "caption": готов текст за публикацията, 2 до 4 изречения плюс „Консумирай отговорно", без хаштагове
   - "visual": какво показва снимката или видеото, едно до две изречения (за видео: стил „Свежо": бърз монтаж, надписи, бутилката в първите две секунди)
   - "audience": за кого е (напр. „подарък за мъж 35 до 55", „домашни коктейли, 25 до 35")
   - "why": защо този продукт в тази седмица, едно изречение (наличност, цена спрямо пазара, повод)
3. "lead": две изречения как да мисли собственикът за месеца.

Формат:
{"lead": "...", "themes": [{"week": 1, "theme": "...", "why": "..."}], "slots": [{"i": 1, "product": "точно име", "product_id": 123, "theme": "...", "caption": "...", "visual": "...", "audience": "...", "why": "..."}]}`;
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
    caption: String(s.caption ?? "").replace(/\s*[—–]\s*/g, ", ").trim(),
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
    .select("id, name, category, price, discount_price, stock_qty, image, availability")
    .eq("availability", "InStock")
    .not("price", "is", null)
    .order("stock_qty", { ascending: false, nullsFirst: false })
    .limit(400);
  if (prodErr) return { ok: false, planId: null, month, slots: 0, productsConsidered: 0, error: prodErr.message };
  const products: PlanProduct[] = ((prodRows ?? []) as Array<Record<string, unknown>>)
    .map((r) => ({
      id: Number(r.id), name: String(r.name ?? ""), category: (r.category as string) ?? null,
      price: r.price != null ? Number(r.price) : null,
      discount_price: r.discount_price != null ? Number(r.discount_price) : null,
      stock_qty: r.stock_qty != null ? Number(r.stock_qty) : null,
      image: (r.image as string) ?? null,
    }))
    .filter((p) => p.name && (p.stock_qty == null || p.stock_qty > 0))
    .slice(0, 220);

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
    user: planUserPrompt({ month, seeds, events, products, edges }),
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

  // Replace the month's plan (a regenerate is a fresh plan; drafted slots keep their posts).
  const { data: planRow, error: planErr } = await sb
    .from("content_plans")
    .upsert({ month, status: "draft", lead: plan.lead, themes: plan.themes, model: PLAN_MODEL } as never, { onConflict: "month" })
    .select("id")
    .single();
  if (planErr || !planRow) return { ok: false, planId: null, month, slots: 0, productsConsidered: products.length, error: planErr?.message ?? "plan upsert failed" };
  const planId = Number((planRow as { id: number }).id);
  await sb.from("content_plan_slots").delete().eq("plan_id", planId).eq("status", "planned");

  const rows = seeds.map((seed, idx) => {
    const s = plan.slots.find((x) => x.i === idx + 1) ?? plan.slots[idx];
    const p = s ? resolve(s) : null;
    return {
      plan_id: planId,
      slot_at: seed.slot_at,
      channels: channelsForKind(seed.kind),
      kind: seed.kind,
      product_id: p?.id ?? null,
      product_name: p?.name ?? s?.product ?? null,
      theme: s?.theme ?? null,
      caption: s?.caption ?? null,
      visual_brief: s?.visual ?? null,
      audience: s?.audience ?? null,
      rationale: s?.why ?? null,
      status: "planned",
    };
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
