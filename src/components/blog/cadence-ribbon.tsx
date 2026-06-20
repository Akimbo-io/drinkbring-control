/**
 * <CadenceRibbon> — the slim, full-width "are we on schedule?" band that leads
 * the /blog page. Same data and colour coding as the old sidebar <CadencePanel>
 * (it reuses that file's tone maps, StatTile and WeeklySparkline verbatim), just
 * laid out horizontally so the live cadence verdict reads first, above the work
 * queue, instead of being pushed below a read-once explainer.
 *
 * Pure server component — all logic is upstream in computeCadence; this only
 * maps state → colour/copy. The long reference notes collapse into a native
 * <details> (no client JS) since they are reference text, not glanceable.
 */
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import {
  BANNER_TONE,
  TEXT_TONE,
  STATE_ICON,
  StatTile,
  WeeklySparkline,
} from "@/components/blog/cadence-panel";
import type { Cadence, CadenceTone } from "@/lib/blog-cadence";

export function CadenceRibbon({ cadence }: { cadence: Cadence }) {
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
    last7 > ceilingPerWeek ? "danger" : last7 < targetPerWeek ? "warning" : "success";

  return (
    <Card>
      <CardContent className="pt-5">
        <div className="mb-4 flex items-center gap-2">
          <Icons.calendar className="size-4 shrink-0 text-brass" aria-hidden />
          <h2 className="display text-base font-medium text-cream">График</h2>
          <Badge tone="neutral" className="ml-auto shrink-0">
            {phaseLabel}
          </Badge>
        </div>

        <div className="lg:flex lg:items-stretch lg:gap-5">
          {/* The headline answer: are we on schedule? */}
          <div
            className={`rounded-md border px-3 py-2.5 ${BANNER_TONE[tone]} lg:flex lg:max-w-sm lg:flex-1 lg:flex-col lg:justify-center`}
          >
            <div className="flex items-center gap-2">
              <StatusIcon className={`size-4 shrink-0 ${TEXT_TONE[tone]}`} aria-hidden />
              <span className={`text-sm font-medium ${TEXT_TONE[tone]}`}>{headline}</span>
            </div>
            <p className="mt-1.5 text-[11px] text-cream-muted leading-relaxed">{detail}</p>
          </div>

          {/* Stat tiles + 8-week volume sparkline */}
          <div className="mt-4 space-y-3 lg:mt-0 lg:min-w-0 lg:flex-1">
            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Публикувани" value={String(totalPublished)} />
              <StatTile
                label="Тази седмица"
                value={`${last7}/${targetPerWeek}`}
                tone={weekTone}
              />
              <StatTile
                label="От последната"
                value={daysSinceLast == null ? "—" : `${daysSinceLast} дни`}
              />
            </div>
            <WeeklySparkline weekly={weekly} target={targetPerWeek} ceiling={ceilingPerWeek} />
          </div>
        </div>

        {/* Trimmed reference — the plan behind the targets, collapsed by default */}
        <details className="group mt-4 border-t border-line pt-3">
          <summary className="flex cursor-pointer select-none list-none items-center gap-2 text-[11px] uppercase tracking-wider text-cream-faint [&::-webkit-details-marker]:hidden">
            <span>Графикът подробно</span>
            <Icons.chevronDown
              className="size-3.5 transition-transform group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <ul className="mt-3 space-y-2 text-xs text-cream-muted leading-relaxed">
            <li>
              <span className="text-cream">Каданс:</span> 2/седмица през първите 12 седмици
              <span className="text-cream"> с реални публикации</span>; 3–5/седмица след тях.
              Таванът расте чак щом наистина публикуваш редовно, не само от изминало време.
            </li>
            <li className="text-cream-faint">
              Индексиране: първи резултати след 30–45 дни; устойчив ефект 3–6 месеца.
              Консистентността бие обема.
            </li>
          </ul>
        </details>
      </CardContent>
    </Card>
  );
}
