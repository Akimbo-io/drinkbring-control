"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty";
import { Icons } from "@/components/ui/icons";
import { useJob } from "@/hooks/use-job";
import { cn } from "@/lib/cn";
import type { ContentPlan, PlanSlot } from "@/lib/social-plan";

type Props = {
  month: string;
  prevMonth: string;
  nextMonth: string;
  monthLabel: string;
  plan: ContentPlan | null;
  knownMonths: string[];
  events: Array<{ day: number; name: string; angle: string }>;
};

const CHANNEL_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok" };
const KIND_LABEL: Record<string, string> = { photo: "Снимка", video: "Видео (Reel)", carousel: "Карусел" };

function fmtSlot(iso: string): string {
  return new Date(iso).toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", weekday: "long", day: "numeric", month: "long" }) +
    ", " + new Date(iso).toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" });
}

export function PlanView({ month, prevMonth, nextMonth, monthLabel, plan, knownMonths, events }: Props) {
  const router = useRouter();
  const [running, setRunning] = React.useState(false);
  const [jobId, setJobId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  useJob(jobId, {
    onReady: () => { router.refresh(); setRunning(false); setJobId(null); },
    onError: () => { setError("Планът не се получи. Опитай пак след малко."); setRunning(false); setJobId(null); },
  });

  async function generate() {
    if (running) return;
    if (plan && !window.confirm("Ще направим нов план за месеца. Слотовете, от които вече има чернови, се запазват. Продължи?")) return;
    setRunning(true);
    setError(null);
    const id = crypto.randomUUID();
    try {
      const res = await fetch("/api/social/plan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: month.slice(0, 7), job_id: id }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (res.status === 402) { setError(json.message ?? "Недостатъчно средства. Захрани от „Баланс“."); setRunning(false); return; }
      if (!res.ok || !json.ok) { setError("Планът не се получи. Опитай пак след малко."); setRunning(false); return; }
      setJobId(id);
    } catch {
      setError("Планът не се получи. Провери интернет връзката и опитай пак.");
      setRunning(false);
    }
  }

  const byWeek = React.useMemo(() => {
    const map = new Map<number, PlanSlot[]>();
    (plan?.slots ?? []).forEach((s) => {
      const d = new Date(s.slot_at);
      const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
      const offset = (first.getUTCDay() + 6) % 7; // Monday = 0
      const week = Math.floor((d.getUTCDate() + offset - 1) / 7) + 1;
      map.set(week, [...(map.get(week) ?? []), s]);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [plan]);

  const themeFor = (week: number) => plan?.themes?.find((t) => t.week === week);
  const drafted = plan?.slots.filter((s) => s.status === "drafted").length ?? 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5">
          <Link href={`/social/plan?month=${prevMonth.slice(0, 7)}`} className="rounded-md px-2 py-1.5 text-cream-muted hover:text-cream" aria-label="Предишен месец"><Icons.chevronLeft className="size-4" /></Link>
          <span className="px-2 text-[13px] font-semibold capitalize">{monthLabel}</span>
          <Link href={`/social/plan?month=${nextMonth.slice(0, 7)}`} className="rounded-md px-2 py-1.5 text-cream-muted hover:text-cream" aria-label="Следващ месец"><Icons.chevronRight className="size-4" /></Link>
          {knownMonths.length > 1 ? (
            <span className="ml-2 hidden text-[11px] text-cream-faint sm:inline">планове: {knownMonths.map((m) => m.slice(0, 7)).join(", ")}</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {error ? <span role="alert" className="text-[11px] text-danger">{error}</span> : null}
          <Button size="sm" onClick={generate} disabled={running}>
            {running ? (<><Icons.loader className="animate-spin" /> Планирам...</>) : plan ? (<><Icons.refresh /> Нов план</>) : (<><Icons.wand /> Направи план</>)}
          </Button>
        </div>
      </div>

      {events.length ? (
        <div className="flex flex-wrap gap-2">
          {events.map((e) => (
            <Badge key={`${e.day}-${e.name}`} tone="brass" title={e.angle}>{e.day}. {e.name}</Badge>
          ))}
        </div>
      ) : null}

      {!plan ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Icons.calendar}
              title={`Още няма план за ${monthLabel}`}
              description="Натисни „Направи план“. Отнема около минута: агентът минава през наличностите, цените спрямо пазара и поводите през месеца и предлага две публикации на седмица."
            />
          </CardContent>
        </Card>
      ) : (
        <>
          {plan.lead ? (
            <Card>
              <CardContent className="flex items-start gap-3 py-4">
                <Icons.sparkles className="mt-0.5 size-4 shrink-0 text-gold" />
                <div className="text-[13.5px] leading-relaxed text-cream-muted">
                  <p>{plan.lead}</p>
                  <p className="mt-1 text-[11.5px] text-cream-faint">{plan.slots.length} публикации · {drafted} с чернова · направен {new Date(plan.created_at).toLocaleDateString("bg-BG")}</p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {byWeek.map(([week, slots]) => {
            const t = themeFor(week);
            return (
              <section key={week} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="text-[15px] font-semibold">Седмица {week}{t?.theme ? `: ${t.theme}` : ""}</h2>
                  {t?.why ? <span className="text-[12px] text-cream-faint">{t.why}</span> : null}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {slots.map((s) => <SlotCard key={s.id} slot={s} onDrafted={() => router.refresh()} />)}
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function SlotCard({ slot, onDrafted }: { slot: PlanSlot; onDrafted: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  async function draft() {
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const res = await fetch("/api/social/plan/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot_id: slot.id }),
      });
      if (!res.ok) { setErr(res.status === 409 ? "Вече има чернова." : "Не се получи. Опитай пак."); setBusy(false); return; }
      onDrafted();
    } catch {
      setErr("Не се получи. Провери връзката.");
    }
    setBusy(false);
  }

  const drafted = slot.status === "drafted";
  return (
    <Card className={cn(drafted && "border-success/40")}>
      <CardContent className="flex flex-col gap-3 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={slot.kind === "video" ? "info" : "neutral"}>{KIND_LABEL[slot.kind] ?? slot.kind}</Badge>
            {slot.channels.map((c) => <Badge key={c} tone="neutral">{CHANNEL_LABEL[c] ?? c}</Badge>)}
          </div>
          <span className="text-[11.5px] text-cream-faint">{fmtSlot(slot.slot_at)}</span>
        </div>
        <div>
          <p className="text-[14px] font-semibold">{slot.product_name ?? "Продукт по избор"}</p>
          {slot.audience ? <p className="text-[11.5px] text-cream-faint">За: {slot.audience}</p> : null}
        </div>
        {slot.caption ? <p className="whitespace-pre-line text-[13px] leading-relaxed text-cream-muted">{slot.caption}</p> : null}
        {slot.visual_brief ? (
          <p className="text-[12px] text-cream-muted"><span className="font-semibold text-cream">Визия:</span> {slot.visual_brief}</p>
        ) : null}
        {slot.rationale ? (
          <p className="text-[12px] text-cream-faint"><span className="font-semibold">Защо:</span> {slot.rationale}</p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {drafted ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-success"><Icons.check className="size-3.5" /> Чернова в опашката</span>
          ) : (
            <span className="text-[11.5px] text-cream-faint">Черновата отива в „Социални“ за снимка и одобрение.</span>
          )}
          <div className="flex items-center gap-2">
            {err ? <span className="text-[11px] text-danger">{err}</span> : null}
            {drafted ? (
              <Button size="sm" variant="secondary" asChild><Link href="/social">Отвори опашката</Link></Button>
            ) : (
              <Button size="sm" onClick={draft} disabled={busy || !slot.caption}>
                {busy ? <Icons.loader className="animate-spin" /> : <Icons.pen />} Направи чернова
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
