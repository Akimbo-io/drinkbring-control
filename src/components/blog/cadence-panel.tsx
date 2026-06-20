/**
 * The live "График" panel on /blog. Reads a computed Cadence (see
 * lib/blog-cadence.ts) and shows, against the SEO-backed target:
 *   - a colour-coded status banner (on track / behind / late / too many / not started),
 *   - three stat tiles (total published · this week vs target · days since last),
 *   - an 8-week mini bar chart with the weekly target marked,
 *   - two trimmed reference lines (cadence plan + indexing expectation).
 *
 * Pure presentational server component: all logic is upstream, so it just maps
 * the status to colours and copy. No "use client" — there's no interactivity.
 */
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import type { Cadence, CadenceState, CadenceTone } from "@/lib/blog-cadence";

// Shared with <CadenceRibbon> (the /blog header band) — exported so the two
// cadence surfaces stay colour/icon-identical without duplicating the maps.
export const BANNER_TONE: Record<CadenceTone, string> = {
  success: "border-success/30 bg-success/5",
  warning: "border-warning/30 bg-warning/5",
  danger: "border-danger/30 bg-danger/5",
  neutral: "border-line bg-surface-2/40",
};

export const TEXT_TONE: Record<CadenceTone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  neutral: "text-cream",
};

export const STATE_ICON: Record<CadenceState, keyof typeof Icons> = {
  not_started: "calendar",
  on_track: "check",
  behind: "clock",
  late: "trendDown",
  over: "flame",
};

export function CadencePanel({ cadence }: { cadence: Cadence }) {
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
      <CardHeader>
        <div>
          <CardTitle>График</CardTitle>
          <CardDescription>Жив каданс по реални публикации</CardDescription>
        </div>
        <Icons.calendar className="text-brass size-5" />
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Status banner — the headline answer: are we on schedule? */}
        <div className={`rounded-md border px-3 py-2.5 ${BANNER_TONE[tone]}`}>
          <div className="flex items-center gap-2">
            <StatusIcon className={`size-4 shrink-0 ${TEXT_TONE[tone]}`} />
            <span className={`text-sm font-medium ${TEXT_TONE[tone]}`}>{headline}</span>
            <Badge tone="neutral" className="ml-auto shrink-0">
              {phaseLabel}
            </Badge>
          </div>
          <p className="mt-1.5 text-[11px] text-cream-muted leading-relaxed">{detail}</p>
        </div>

        {/* Stat tiles */}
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

        {/* 8-week volume sparkline with the weekly target marked */}
        <WeeklySparkline
          weekly={weekly}
          target={targetPerWeek}
          ceiling={ceilingPerWeek}
        />

        {/* Trimmed reference — the plan behind the targets */}
        <ul className="space-y-2 text-xs text-cream-muted leading-relaxed border-t border-line pt-3">
          <li>
            <span className="text-cream">Каданс:</span> 2/седмица през първите 12 седмици
            <span className="text-cream"> с реални публикации</span>; 3–5/седмица след тях.
            Таванът расте чак щом наистина публикуваш редовно — не само от изминало време.
          </li>
          <li className="text-cream-faint">
            Индексиране: първи резултати след 30–45 дни; устойчив ефект 3–6 месеца.
            Консистентността бие обема.
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

export function StatTile({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: CadenceTone;
}) {
  return (
    <div className="rounded-md border border-line bg-surface-2/40 px-2 py-2.5 text-center">
      <div className={`text-base font-semibold mono-num ${TEXT_TONE[tone]}`}>{value}</div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wider text-cream-faint">
        {label}
      </div>
    </div>
  );
}

export function WeeklySparkline({
  weekly,
  target,
  ceiling,
}: {
  weekly: Cadence["weekly"];
  target: number;
  ceiling: number;
}) {
  // Scale headroom so the target line and any spike both fit comfortably.
  const peak = weekly.reduce((m, w) => Math.max(m, w.count), 0);
  const scale = Math.max(peak, ceiling, target) + 1;
  const targetPct = (target / scale) * 100;

  return (
    <div>
      <div className="relative flex items-end justify-between gap-1 h-14">
        {/* Dashed weekly-target guide line */}
        <div
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-brass/40"
          style={{ bottom: `${targetPct}%` }}
          aria-hidden
        />
        {weekly.map((w, i) => {
          const heightPct = Math.max((w.count / scale) * 100, w.count > 0 ? 8 : 2);
          const barTone =
            w.count > ceiling
              ? "bg-danger/70"
              : w.count >= target
                ? "bg-success/70"
                : w.count > 0
                  ? "bg-brass/60"
                  : "bg-line";
          return (
            <div
              key={i}
              className="relative flex-1 flex items-end h-full"
              title={`${w.label}: ${w.count} ${w.count === 1 ? "статия" : "статии"}`}
            >
              <div
                className={`w-full rounded-sm ${barTone}`}
                style={{ height: `${heightPct}%` }}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[10px] text-cream-faint">
        Публикации/седмица (последни 8) · <span className="text-brass">––</span> цел{" "}
        {target}/седмица
      </p>
    </div>
  );
}
