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

test("monthSlots: a Monday photo and a Thursday video every week, 19:00 Sofia", () => {
  const slots = plan.monthSlots("2026-11-01");
  const mondays = slots.filter((s) => s.kind === "photo").length;
  const thursdays = slots.filter((s) => s.kind === "video").length;
  assert.equal(mondays, 5);   // Nov 2026: 2, 9, 16, 23, 30
  assert.equal(thursdays, 4); // 5, 12, 19, 26
  for (const s of slots) {
    const d = new Date(s.slot_at);
    const local = d.toLocaleString("en-GB", { timeZone: "Europe/Sofia", hour12: false });
    assert.ok(local.includes("19:00"), `${s.slot_at} -> ${local}`);
  }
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

test("prompt lists every slot and every product once", () => {
  const seeds = plan.monthSlots("2026-11-01");
  const user = plan.planUserPrompt({
    month: "2026-11-01",
    seeds,
    events: plan.seasonalEvents("2026-11-01"),
    products: [{ id: 1, name: "Тест 700 ml", category: "Уиски", price: 20, discount_price: null, stock_qty: 5, image: null }],
    edges: [{ name: "Тест 700 ml", ourPrice: 20, marketAvg: 22, rank: 1, shops: 5 }],
  });
  assert.ok(user.includes("9. понеделник") && user.includes("#1 | Тест 700 ml"));
  assert.ok(user.includes("Черен петък"));
});
