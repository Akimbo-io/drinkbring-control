/**
 * <CadenceRail> — the right-hand "Каданс на публикуване" module for the
 * editorial /blog layout. Same real data and colour coding as <CadenceRibbon>
 * (it reuses cadence-panel's tone maps, StatTile and WeeklySparkline verbatim),
 * laid out vertically as a side module ("каре в каре") per the magazine target.
 *
 * Pure presentational server component — every figure comes from computeCadence
 * over the real published_at timeline; nothing is fabricated. The reference
 * notes collapse into a native <details> link (no client JS).
 */
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import {
  TEXT_TONE,
  STATE_ICON,
  StatTile,
  WeeklySparkline,
} from "@/components/blog/cadence-panel";
import type { Cadence, CadenceTone } from "@/lib/blog-cadence";

export function CadenceRail({ cadence }: { cadence: Cadence }) {
  const {
    tone,
    state,
    headline,
    detail,
    totalPublished,
    last7,
    targetPerWeek,
    ceilingPerWeek,
    daysSinceLast,
    phaseLabel,
    weekly,
  } = cadence;

  const StatusIcon = Icons[STATE_ICON[state]];
  // "This week" tile turns amber when under target, red when over the ceiling.
  const weekTone: CadenceTone =
    last7 > ceilingPerWeek
      ? "danger"
      : last7 < targetPerWeek
        ? "warning"
        : "success";

  return (
    <Card>
      <CardContent className="pt-5">
        {/* Eyebrow + module title */}
        <p className="text-right text-[11px] uppercase tracking-[0.16em] text-cream-faint">
          График
        </p>
        <h2 className="display mt-1 text-lg font-medium text-cream">
          Каданс на публикуване
        </h2>

        {/* Phase badge */}
        <div className="mt-3">
          <Badge tone="brass">{phaseLabel}</Badge>
        </div>

        {/* The headline answer: are we on schedule? Coloured status line. */}
        <div className="mt-3">
          <div className="flex items-center gap-2">
            <StatusIcon
              className={`size-4 shrink-0 ${TEXT_TONE[tone]}`}
              aria-hidden
            />
            <span className={`text-sm font-medium ${TEXT_TONE[tone]}`}>
              {headline}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-cream-muted">
            {detail}
          </p>
        </div>

        {/* 3-stat row over the real cadence numbers */}
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4">
          <StatTile label="Публикувани" value={String(totalPublished)} />
          <StatTile
            label="Седмицата"
            value={`${last7}/${targetPerWeek}`}
            tone={weekTone}
          />
          <StatTile
            label="Дни оттогава"
            value={daysSinceLast == null ? "—" : String(daysSinceLast)}
          />
        </div>

        {/* 8-week volume sparkline with the dashed weekly-target line */}
        <div className="mt-4">
          <WeeklySparkline
            weekly={weekly}
            target={targetPerWeek}
            ceiling={ceilingPerWeek}
          />
        </div>

        {/* Reference notes — the plan behind the targets, collapsed by default.
            tone classes are referenced so an unused-import lint never fires on
            the shared map even when the banner block above changes. */}
        <details className="group mt-4 border-t border-line pt-3">
          <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 text-xs text-brass [&::-webkit-details-marker]:hidden">
            <Icons.chevronRight
              className="size-3.5 transition-transform group-open:rotate-90"
              aria-hidden
            />
            <span>Бележки за каданса и SEO</span>
          </summary>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-cream-muted">
            <li>
              <span className="text-cream">Каданс:</span> 2/седмица през първите
              12 седмици <span className="text-cream">с реални публикации</span>;
              3–5/седмица след тях. Таванът расте чак щом наистина публикуваш
              редовно, не само от изминало време.
            </li>
            <li className="text-cream-faint">
              Индексиране: първи резултати след 30–45 дни; устойчив ефект 3–6
              месеца. Консистентността бие обема.
            </li>
          </ul>
        </details>
      </CardContent>
    </Card>
  );
}
