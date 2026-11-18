/**
 * Prints the monthly content calendar (DrinkBring scheme, Sep 2026) for one
 * or more months. No database, no API call, no cost: it shows the slots the
 * generator fills, with the day, time, post type, format, channels and the
 * theme angle. Products and texts come from the live catalog and one Claude
 * call when "Нов план" is pressed in the dashboard.
 *
 * Run: npx tsx scripts/_social-plan-print.mts 2026-10 2026-11
 */
const cal = await import("../src/lib/social-calendar");
const plan = await import("../src/lib/social-plan");

const months = process.argv.slice(2).length ? process.argv.slice(2) : ["2026-10", "2026-11"];
const KIND: Record<string, string> = { photo: "снимка", video: "видео", carousel: "карусел" };
const time = (iso: string) => new Date(iso).toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" });

for (const raw of months) {
  const month = plan.parseMonth(raw);
  if (!month) { console.error(`bad month: ${raw}`); continue; }
  const c = cal.buildCalendar(month);
  const inputs = cal.normalizeMonthInputs(null);
  const rows = plan.assemblePlanRows(c, { lead: "", slots: [] }, { newProducts: [], catalog: [], news: [], inputs, zodiacText: null });
  const themes = plan.calendarThemes(c, inputs);
  console.log(`\n=== ${plan.monthLabelBg(month).toUpperCase()} · зодия на седмица 2: ${c.sign.name} · ${c.seeds.length} поста ===`);
  const events = plan.seasonalEvents(month);
  if (events.length) console.log(`Поводи: ${events.map((e) => `${e.day} ${e.name}`).join("; ")}`);
  for (const w of c.weeks) {
    console.log(`\nСедмица ${w.week} (${w.from} до ${w.to}): ${w.title}`);
    const seeds = c.seeds.filter((s) => s.week === w.week);
    if (seeds.length === 0) { console.log(`  [няма постове] ${themes.find((t) => t.week === w.week)?.why}`); continue; }
    if (w.week === 3) {
      const used = new Set(seeds.map((s) => s.weekday));
      const empty = [...cal.WEEKDAYS_BG.slice(1), cal.WEEKDAYS_BG[0]].filter((d) => !used.has(d));
      if (empty.length) console.log(`  (без постове: ${empty.join(", ")})`);
    }
    for (const s of seeds) {
      const r = rows[c.seeds.indexOf(s)];
      const extra = s.type === "repost" ? ` -> копие на слот ${s.repostOf}` : s.type === "double_offer" ? ` -> ${r.product_name}` : "";
      console.log(`  ${String(s.i).padStart(2)}. ${s.date} ${s.weekday.padEnd(10)} ${time(s.slot_at)}  ${s.label}${s.angle ? ` · ъгъл: ${s.angle}` : ""}  [${KIND[s.kind]}: ${s.channels.join(", ")}]${extra}`);
    }
  }
}
