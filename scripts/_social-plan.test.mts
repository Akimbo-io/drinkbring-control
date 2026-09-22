/**
 * Pure helpers of the monthly content plan.
 * Run: npx tsx --test scripts/_social-plan.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const plan = await import("../src/lib/social-plan");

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
  assert.equal(p.themes.length, 1);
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
