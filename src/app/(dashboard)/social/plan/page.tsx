/**
 * /social/plan — the monthly content plan (contract A.3.1) in Frina's template.
 *
 * Week 1 the newest products (one a day) plus a drinks-news post; week 2 gift
 * ideas for the month's zodiac sign, woman and man alternating, Sunday
 * repeats; week 3 two-bottle deals (filled by the team), a cocktail and a
 * story video. „Направи чернова" turns a slot into drafts in the normal
 * queue; nothing here publishes.
 */
import { PageHeader } from "@/components/ui/sectiontitle";
import { PlanView } from "@/components/social/plan-view";
import { getSetting } from "@/lib/app-settings";
import { getContentPlan, listPlanMonths, monthLabelBg, parseMonth, seasonalEvents, shiftMonth, zodiacForMonth } from "@/lib/social-plan";
import type { ZodiacKey } from "@/lib/social-plan-template";

export const dynamic = "force-dynamic";

function currentMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export default async function SocialPlanPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const month = parseMonth(sp.month) ?? shiftMonth(currentMonth(), 1);
  const [plan, months, zodiacNotes] = await Promise.all([
    getContentPlan(month),
    listPlanMonths(12),
    getSetting<Partial<Record<ZodiacKey, string>>>("zodiac_notes"),
  ]);
  const events = seasonalEvents(month);
  const zodiac = zodiacForMonth(month);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Социални"
        title={`План за ${monthLabelBg(month)}`}
        description="Месецът по шаблона на Фрина: седмица 1 новите продукти и една новина, седмица 2 подаръци по зодия, седмица 3 двойни оферти, коктейл и видео история. Агентът предлага продукт, текст и визия за всеки слот; ти одобряваш слот по слот."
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
      />
    </div>
  );
}
