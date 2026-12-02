/**
 * /social/plan — the monthly content plan (contract A.3.1).
 *
 * Follows the calendar schema (lib/social-calendar): week 1 new products + one
 * news item, week 2 zodiac gifts, week 3 double offers + cocktail + video,
 * week 4 waiting for DrinkBring. The client inputs (double offers, zodiac
 * description, week 4 note) are edited here too.
 * „Направи чернова" turns a slot into drafts in the normal queue;
 * nothing here publishes.
 */
import { PageHeader } from "@/components/ui/sectiontitle";
import { PlanView } from "@/components/social/plan-view";
import { getSetting } from "@/lib/app-settings";
import { getContentPlan, listPlanMonths, monthLabelBg, parseMonth, seasonalEvents, shiftMonth, zodiacForMonth } from "@/lib/social-plan";
import { buildCalendar, monthInputsKey, normalizeMonthInputs, zodiacSettingKey, type ZodiacTexts } from "@/lib/social-calendar";
import type { ZodiacKey } from "@/lib/social-plan-template";

export const dynamic = "force-dynamic";

function currentMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export default async function SocialPlanPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const month = parseMonth(sp.month) ?? shiftMonth(currentMonth(), 1);
  const [plan, months, zodiacNotes, rawInputs, zodiacTexts] = await Promise.all([
    getContentPlan(month),
    listPlanMonths(12),
    getSetting<Partial<Record<ZodiacKey, string>>>("zodiac_notes"),
    getSetting(monthInputsKey(month)),
    getSetting<ZodiacTexts>(zodiacSettingKey),
  ]);
  const events = seasonalEvents(month);
  const zodiac = zodiacForMonth(month);
  const calendar = buildCalendar(month);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Социални"
        title={`План за ${monthLabelBg(month)}`}
        description="Месецът по схемата на DrinkBring: първата седмица нови продукти и една новина, втората подаръци по зодия, третата двойни оферти, коктейл и видео. Четвъртата седмица чака DrinkBring. Агентът пише текстовете, ти одобряваш пост по пост."
      />
      <PlanView
        month={month}
        prevMonth={shiftMonth(month, -1)}
        nextMonth={shiftMonth(month, 1)}
        monthLabel={monthLabelBg(month)}
        plan={plan}
        knownMonths={months}
        events={events}
        zodiac={zodiac}
        zodiacNotes={zodiacNotes ?? {}}
        calendar={calendar}
        inputs={normalizeMonthInputs(rawInputs)}
        zodiacText={zodiacTexts?.[calendar.sign.key] ?? ""}
      />
    </div>
  );
}