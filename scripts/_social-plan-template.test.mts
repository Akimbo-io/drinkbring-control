/**
 * Frina's monthly template — pure helpers.
 * Run: npx tsx --test scripts/_social-plan-template.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const t = await import("../src/lib/social-plan-template");

const sofia = (iso: string) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Sofia", weekday: "short", hour: "2-digit", minute: "2-digit" });

test("October 2026: first Monday is the 5th, week 2 is Libra (Frina's example)", () => {
  assert.equal(t.firstMonday(2026, 10), 5);
  assert.equal(t.zodiacForMonth("2026-10-01").name, "Везни");
});

test("week 1: seven new-product posts Mon–Sun at 19:00 plus a Wednesday news post", () => {
  const w1 = t.monthSlots("2026-10-01").filter((s) => s.week === 1);
  assert.equal(w1.filter((s) => s.template === "new_product").length, 7);
  assert.equal(w1.filter((s) => s.template === "news").length, 1);
  const news = w1.find((s) => s.template === "news")!;
  assert.equal(news.dayLabel, "сряда");
  assert.ok(sofia(news.slot_at).includes("12:00"));
  for (const s of w1.filter((s) => s.template === "new_product")) assert.ok(sofia(s.slot_at).includes("19:00"));
});

test("week 2: woman/man alternating Mon–Sat, Sunday repeats Monday and Tuesday", () => {
  const all = t.monthSlots("2026-10-01");
  const w2 = all.filter((s) => s.week === 2);
  const gifts = w2.filter((s) => s.template === "zodiac_gift");
  assert.deepEqual(gifts.map((s) => s.gender), ["жена", "мъж", "жена", "мъж", "жена", "мъж"]);
  assert.deepEqual(gifts.map((s) => s.dayLabel), ["понеделник", "вторник", "сряда", "четвъртък", "петък", "събота"]);
  const reposts = w2.filter((s) => s.template === "repost");
  assert.equal(reposts.length, 2);
  for (const r of reposts) {
    assert.equal(r.dayLabel, "неделя");
    assert.equal(all[r.repostOf!].template, "zodiac_gift");
  }
  assert.deepEqual(reposts.map((r) => all[r.repostOf!].dayLabel), ["понеделник", "вторник"]);
});

test("week 3: wine Monday and vodka Wednesday at 19:00, whisky Friday at noon, cocktail Friday, video Saturday", () => {
  const w3 = t.monthSlots("2026-10-01").filter((s) => s.week === 3);
  const deals = w3.filter((s) => s.template === "bundle_deal");
  assert.deepEqual(deals.map((s) => [s.dayLabel, s.deal]), [["понеделник", "вино"], ["сряда", "водка"], ["петък", "уиски"]]);
  for (const s of deals) assert.ok(sofia(s.slot_at).includes(s.deal === "уиски" ? "12:00" : "19:00"));
  assert.equal(w3.find((s) => s.template === "cocktail")!.dayLabel, "петък");
  const video = w3.find((s) => s.template === "story_video")!;
  assert.equal(video.dayLabel, "събота");
  assert.equal(video.kind, "video");
  assert.equal(w3.filter((s) => s.dayLabel === "неделя").length, 0);
});

test("generated slot times match the dashboard calendar", async () => {
  const calendar = await import("../src/lib/social-calendar");
  for (const month of ["2026-10-01", "2026-11-01", "2027-02-01"]) {
    assert.deepEqual(
      t.monthSlots(month).map((s) => s.slot_at),
      calendar.buildCalendar(month).seeds.map((s) => s.slot_at),
      month,
    );
  }
});

test("week 4 and later are empty; every slot is inside the month", () => {
  for (const month of ["2026-10-01", "2026-11-01", "2026-02-01"]) {
    const all = t.monthSlots(month);
    assert.equal(all.filter((s) => s.week >= 4).length, 0);
    for (const s of all) assert.equal(t.monthOf(s.slot_at), month, `${s.slot_at} in ${month}`);
  }
});

test("slotTemplate recovers a stored slot's template from its time", () => {
  const all = t.monthSlots("2026-11-01");
  for (const s of all) {
    const back = t.slotTemplate(s.slot_at);
    assert.ok(back, s.slot_at);
    assert.equal(back!.template, s.template);
  }
  assert.equal(t.slotTemplate("2026-11-03T09:00:00.000Z"), null);
});

test("zodiacSign boundaries", () => {
  assert.equal(t.zodiacSign(9, 22).name, "Дева");
  assert.equal(t.zodiacSign(9, 23).name, "Везни");
  assert.equal(t.zodiacSign(10, 22).name, "Везни");
  assert.equal(t.zodiacSign(10, 23).name, "Скорпион");
  assert.equal(t.zodiacSign(12, 22).name, "Козирог");
  assert.equal(t.zodiacSign(1, 19).name, "Козирог");
  assert.equal(t.zodiacSign(1, 20).name, "Водолей");
  assert.equal(t.zodiacSign(3, 20).name, "Риби");
  assert.equal(t.zodiacSign(3, 21).name, "Овен");
});

test("every sign has default notes", () => {
  for (const z of t.ZODIAC) assert.ok(t.ZODIAC_DEFAULT_NOTES[z.key].length > 10, z.key);
});
