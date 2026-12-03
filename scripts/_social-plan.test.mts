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

test("descriptionExcerpt strips HTML and cuts on a sentence", () => {
  const html = "<p>Първо изречение е тук.</p><p>Второто е малко по-дълго и описва вкуса на напитката подробно.</p>";
  assert.equal(cal.descriptionExcerpt(html, 40), "Първо изречение е тук.");
  assert.equal(cal.descriptionExcerpt(null), "");
});

test("saved offer data reaches the model only when bottles and price are present", () => {
  const seeds = plan.monthSlots("2026-11-01");
  const offers = [
    { bottles: "Cabernet + Merlot", price: "39,90 €" },
    { bottles: "Vodka A + Vodka B", price: "" },
    { bottles: "", price: "50,00 €" },
  ];
  const indexes = plan.modelSlotIndexes(seeds, offers);
  const dealIndexes = seeds.flatMap((s, i) => s.template === "bundle_deal" ? [i] : []);
  assert.deepEqual(indexes.filter((i) => dealIndexes.includes(i)), [dealIndexes[0]]);
  const user = plan.planUserPrompt({
    month: "2026-11-01",
    seeds,
    events: plan.seasonalEvents("2026-11-01"),
    products: [],
    edges: [],
    newest: [],
    zodiac: { name: "Скорпион", notes: "торфено уиски" },
    news: [],
    offers,
  });
  assert.ok(user.includes("Cabernet + Merlot"));
  assert.ok(user.includes("39,90 €"));
  assert.ok(!user.includes("Vodka A + Vodka B"));
});

test("fixLevaPrices: leva is computed from euro at 1.95583, never doubled", () => {
  assert.equal(plan.fixLevaPrices("Цена: 45,00 € / 90,00 лв. Консумирай отговорно."), "Цена: 45,00 € / 88,01 лв. Консумирай отговорно.");
  assert.equal(plan.fixLevaPrices("104,90 € / 209,80 лв"), "104,90 € / 205,17 лв.");
  assert.equal(plan.fixLevaPrices("само 23 € / 46 лв.!"), "само 23 € / 44,98 лв.!");
  assert.equal(plan.fixLevaPrices("1 250,00 € / 2 500,00 лв."), "1 250,00 € / 2444,79 лв.");
  assert.equal(plan.fixLevaPrices("две за 39 € / 76,28 лв."), "две за 39 € / 76,28 лв.");
  assert.equal(plan.fixLevaPrices("без цена в лева: 45,00 €"), "без цена в лева: 45,00 €");
});

test("fixLevaPrices: a number before the price is not read as its thousands", () => {
  assert.equal(
    plan.fixLevaPrices("Johnnie Walker 18 104,90 € / 209,80 лв. Наздраве"),
    "Johnnie Walker 18 104,90 € / 205,17 лв. Наздраве",
  );
  // the leva figure fits no reading of the euro figure: leave the text alone
  assert.equal(plan.fixLevaPrices("45,00 € / 12,00 лв."), "45,00 € / 12,00 лв.");
});

test("parsePlanJson: captions come back with the leva price corrected", () => {
  const text = '{"slots": [{"i": 1, "product": "Debowa", "caption": "Цена: 59,00 € / 118,00 лв. Консумирай отговорно."}]}';
  assert.equal(plan.parsePlanJson(text, 1).slots[0].caption, "Цена: 59,00 € / 115,39 лв. Консумирай отговорно.");
});
