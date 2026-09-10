/**
 * /social/plan — the monthly content plan (contract A.3.1).
 *
 * Two posts a week: Monday photo, Thursday video. Each slot carries a product,
 * a ready caption, a visual brief, an audience and the reason. "Направи
 * чернова" turns a slot into drafts in the normal queue; nothing here publishes.
 */
import { PageHeader } from "@/components/ui/sectiontitle";
import { PlanView } from "@/components/social/plan-view";
import { getContentPlan, listPlanMonths, monthLabelBg, parseMonth, seasonalEvents, shiftMonth } from "@/lib/social-plan";

export const dynamic = "force-dynamic";

function currentMonth(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export default async function SocialPlanPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const month = parseMonth(sp.month) ?? shiftMonth(currentMonth(), 1);
  const [plan, months] = await Promise.all([getContentPlan(month), listPlanMonths(12)]);
  const events = seasonalEvents(month);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Социални"
        title={`План за ${monthLabelBg(month)}`}
        description="Една снимка в понеделник, едно видео в четвъртък. Агентът предлага продукт, текст и визия за всеки слот от наличностите, цените спрямо пазара и поводите през месеца. Ти одобряваш слот по слот."
      />
      <PlanView
        month={month}
        prevMonth={shiftMonth(month, -1)}
        nextMonth={shiftMonth(month, 1)}
        monthLabel={monthLabelBg(month)}
        plan={plan}
        knownMonths={months}
        events={events}
      />
    </div>
  );
}
