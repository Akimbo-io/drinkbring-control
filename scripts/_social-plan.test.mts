/**
 * Pure helpers of the monthly content plan.
 * Run: npx tsx --test scripts/_social-plan.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const plan = await import("../src/lib/social-plan");
const cal = await import("../src/lib/social-calendar");

test("parseMonth accepts YYYY-MM and YYYY-MM-DD, rejects junk", () => {
  assert.equal(plan.parseMonth("2026-11"), "2026-11-01");
  assert.equal(plan.parseMonth("2026-11-15"), "2026-11-01");
  assert.equal(plan.parseMonth("2026-13"), null);
  assert.equal(plan.parseMonth("nov"), null);
  assert.equal(plan.parseMonth(undefined), null);
});

test("monthSlots follows Frina's template (details in _social-plan-template.test.mts)", () => {
  const slots = plan.monthSlots("2026-11-01");
  assert.equal(slots.filter((s) => s.template === "new_product").length, 7);
  assert.equal(slots.filter((s) => s.template === "zodiac_gift").length, 6);
  assert.equal(slots.filter((s) => s.template === "bundle_deal").length, 3);
  assert.equal(slots.filter((s) => s.kind === "video").length, 1);
});

test("sofiaToIso respects summer and winter time", () => {
  assert.equal(plan.sofiaToIso(2026, 7, 15, 19), "2026-07-15T16:00:00.000Z"); // EEST = UTC+3
  assert.equal(plan.sofiaToIso(2026, 12, 15, 19), "2026-12-15T17:00:00.000Z"); // EET = UTC+2
});

test("Black Friday and Orthodox Easter dates", () => {
  assert.equal(plan.blackFriday(2026), 27);
  assert.equal(plan.blackFriday(2025), 28);
  assert.deepEqual(plan.easterOrthodox(2026), { month: 4, day: 12 });
  assert.deepEqual(plan.easterOrthodox(2025), { month: 4, day: 20 });
});

test("seasonal events: November carries Black Friday, December carries Nikulden and Christmas", () => {
  const nov = plan.seasonalEvents("2026-11-01").map((e) => e.name);
  assert.ok(nov.includes("Черен петък"));
  const dec = plan.seasonalEvents("2026-12-01").map((e) => e.name);
  assert.ok(dec.includes("Никулден") && dec.includes("Коледа"));
});

test("parsePlanJson: takes the first object, repairs trailing commas, strips dashes", () => {
  const text = 'Ето плана:\n{"lead": "Ноември е за уиски — и подаръци", "themes": [{"week": 1, "theme": "Загрявка", "why": "цени"},], "slots": [{"i": 1, "product": "Jack Daniels", "product_id": 5334, "theme": "Загрявка", "caption": "Запомни цената — после сравни.", "visual": "бутилка", "audience": "мъже 30 до 50", "why": "най-търсен"}]}\nКрай.';
  const p = plan.parsePlanJson(text, 9);
  assert.equal(p.lead, "Ноември е за уиски, и подаръци");
    assert.equal(p.slots[0].product_id, 5334);
  assert.equal(p.slots[0].caption, "Запомни цената, после сравни.");
});

test("channelsForKind: videos go everywhere, photos to Facebook and Instagram", () => {
  assert.deepEqual(plan.channelsForKind("video"), ["instagram", "tiktok", "facebook"]);
  assert.deepEqual(plan.channelsForKind("photo"), ["facebook", "instagram"]);
});

test("prompt: model slots only, new products fixed, deals and reposts left to code", () => {
  const seeds = plan.monthSlots("2026-11-01");
  const user = plan.planUserPrompt({
    month: "2026-11-01",
    seeds,
    events: plan.seasonalEvents("2026-11-01"),
    products: [{ id: 1, name: "Тест 700 ml", category: "Уиски", price: 20, discount_price: null, stock_qty: 5, image: null }],
    edges: [{ name: "Тест 700 ml", ourPrice: 20, marketAvg: 22, rank: 1, shops: 5 }],
    newest: [{ id: 1, name: "Тест 700 ml", category: "Уиски", price: 20, discount_price: null, stock_qty: 5, image: null }],
    zodiac: { name: "Скорпион", notes: "торфено уиски" },
    news: ["Нова дестилерия в Шотландия (VinePair)"],
  });
  assert.ok(user.includes("НОВ ПРОДУКТ: #1 Тест 700 ml"));
  assert.ok(user.includes("ПОДАРЪК ПО ЗОДИЯ СКОРПИОН за ЖЕНА"));
  assert.ok(user.includes("Черен петък") && user.includes("Нова дестилерия"));
  // the deals and the Sunday reposts are not asked of the model
  assert.ok(!user.includes("Двойна оферта:") || !/^\d+\..*Двойна оферта/m.test(user));
  const modelIdx = plan.modelSlotIndexes(seeds);
  assert.equal(modelIdx.length, seeds.length - 3 - 2);
  for (const i of modelIdx) assert.ok(user.includes(`${i + 1}. `), `slot ${i + 1} listed`);
});

const empty = { lead: "", slots: [] };
const noInputs = { offers: [], week4_note: "" };
const ctx0 = { newProducts: [], catalog: [], news: [], inputs: cal.normalizeMonthInputs(noInputs), zodiacText: null };

test("calendar weeks run Monday to Sunday from the first Monday, no overlap between months", () => {
  const oct = cal.buildCalendar("2026-10-01");
  const nov = cal.buildCalendar("2026-11-01");
  assert.equal(oct.weeks[0].from, "2026-10-05");
  assert.equal(oct.weeks.at(-1)!.to, "2026-11-01");
  assert.equal(nov.weeks[0].from, "2026-11-02");
  assert.equal(nov.weeks.length, 5); // Nov 30 starts a 5th week, held until DrinkBring defines it
  assert.ok(nov.weeks.slice(3).every((w) => !w.defined));
});

test("zodiac sign of week 2: October = Везни, November = Скорпион, January = Козирог", () => {
  assert.equal(cal.buildCalendar("2026-10-01").sign.name, "Везни");
  assert.equal(cal.buildCalendar("2026-11-01").sign.name, "Скорпион");
  assert.equal(cal.buildCalendar("2027-01-01").sign.name, "Козирог");
  assert.equal(cal.zodiacFor(10, 22).key, "libra");
  assert.equal(cal.zodiacFor(10, 23).key, "scorpio");
});

test("October 2026 follows the client scheme exactly", () => {
  const c = cal.buildCalendar("2026-10-01");
  const types = (w: number) => c.seeds.filter((s) => s.week === w).map((s) => s.type);
  // week 1: 7 new products + exactly one news item
  assert.equal(types(1).filter((t) => t === "new_product").length, 7);
  assert.equal(types(1).filter((t) => t === "news").length, 1);
  assert.equal(c.seeds.filter((s) => s.type === "news").length, 1);
  // week 2: Mon woman, Tue man ... Sat man, Sun reposts Mon + Tue
  const w2 = c.seeds.filter((s) => s.week === 2);
  assert.deepEqual(w2.map((s) => s.weekday + ":" + s.type), [
    "понеделник:zodiac_woman", "вторник:zodiac_man", "сряда:zodiac_woman", "четвъртък:zodiac_man",
    "петък:zodiac_woman", "събота:zodiac_man", "неделя:repost", "неделя:repost",
  ]);
  assert.deepEqual(w2.filter((s) => s.type === "repost").map((s) => s.repostOf), [w2[0].i, w2[1].i]);
  // week 3 (Frina, mid-Sep): Mon wine, Wed vodka, Fri whisky + cocktail, Sat video; Tue/Thu/Sun empty
  const w3 = c.seeds.filter((s) => s.week === 3);
  assert.deepEqual(w3.map((s) => `${s.weekday}:${s.type}${s.spirit ? ":" + s.spirit : ""}`), [
    "понеделник:double_offer:wine", "сряда:double_offer:vodka", "петък:double_offer:whisky", "петък:cocktail", "събота:video_story",
  ]);
  assert.ok(!w3.some((s) => ["вторник", "четвъртък", "неделя"].includes(s.weekday)));
  assert.ok(c.seeds.filter((s) => s.type === "cocktail" || s.kind === "video").every((s) => s.week === 3));
  // week 4: nothing invented
  assert.equal(c.seeds.filter((s) => s.week >= 4).length, 0);
});

test("assemblePlanRows without data: every slot present, nothing invented, clear waiting notes", () => {
  const c = cal.buildCalendar("2026-10-01");
  const rows = plan.assemblePlanRows(c, empty, ctx0);
  assert.equal(rows.length, c.seeds.length);
  assert.ok(rows.every((r) => r.caption === null));
  assert.equal(rows.find((r) => r.theme === "Двойна оферта: вино")!.product_name, "Оферта вино: чака бутилките и цената");
  assert.equal(cal.normalizeMonthInputs(null).offers.length, 3);
});

test("assemblePlanRows: new product gets the link, offer uses the client input, Sunday copies Monday", () => {
  const c = cal.buildCalendar("2026-10-01");
  const np = { id: 7, name: "Нов джин 700 ml", url: "https://drinkbring.com/product/nov-djin", category: "Джин", price: 30, discount_price: null, stock_qty: 4, image: "x", excerpt: "Свеж джин." };
  const gift = { id: 9, name: "Коняк XO", url: "https://drinkbring.com/product/xo", category: "Коняк", price: 90, discount_price: null, stock_qty: 3, image: "y" };
  const inputs = cal.normalizeMonthInputs({ offers: [{ bottles: "Jameson + Bushmills", price: "39,90 €" }] });
  const mon = c.seeds.find((s) => s.type === "zodiac_woman")!;
  const model = { lead: "", slots: [
    { i: 1, product: "Нов джин 700 ml", product_id: 7, caption: "Нов джин. — Консумирай отговорно.", visual: "", audience: "", why: "", news_index: null },
    { i: mon.i, product: "Коняк XO", product_id: 9, caption: "За Везни.", visual: "", audience: "", why: "", news_index: null },
    { i: c.seeds.find((s) => s.offerIndex === 0)!.i, product: "", product_id: null, caption: "Две бутилки.", visual: "", audience: "", why: "", news_index: null },
  ] };
  const rows = plan.assemblePlanRows(c, model, { ...ctx0, newProducts: [np], catalog: [gift], inputs });
  assert.equal(rows[0].caption, "Нов джин.\n\nhttps://drinkbring.com/product/nov-djin\n\nКонсумирай отговорно.");
  assert.equal(rows[0].kind, "carousel");
  const offer = rows.find((r) => r.theme === "Двойна оферта: вино")!;
  assert.equal(offer.product_name, "Jameson + Bushmills, 39,90 €");
  const sunday = rows.find((r) => r.theme === "Повторение на понеделник")!;
  assert.equal(sunday.product_id, 9);
  assert.ok(sunday.caption!.includes("https://drinkbring.com/product/xo"));
});

test("descriptionExcerpt strips HTML and cuts on a sentence", () => {
  const html = "<p>Първо изречение е тук.</p><p>Второто е малко по-дълго и описва вкуса на напитката подробно.</p>";
  assert.equal(cal.descriptionExcerpt(html, 40), "Първо изречение е тук.");
  assert.equal(cal.descriptionExcerpt(null), "");
});

test("prompt lists only the slots the model writes, with the zodiac sign", () => {
  const c = cal.buildCalendar("2026-11-01");
  const seeds = plan.modelSeeds(c, ctx0);
  assert.ok(seeds.every((s) => s.type !== "repost" && s.type !== "double_offer" && s.type !== "new_product" && s.type !== "news"));
  const user = plan.planUserPrompt({ cal: c, seeds, events: plan.seasonalEvents("2026-11-01"), newProducts: [], catalog: [{ id: 1, name: "Тест 700 ml", url: null, category: "Уиски", price: 20, discount_price: null, stock_qty: 5, image: null }], news: [], zodiacText: null, inputs: ctx0.inputs, edges: [] });
  assert.ok(user.includes("Скорпион") && user.includes("#1 | Тест 700 ml"));
  assert.ok(user.includes("Черен петък"));
});
});
