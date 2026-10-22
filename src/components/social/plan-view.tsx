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
import { Input, Textarea } from "@/components/ui/input";
import type { ContentPlan, PlanSlot } from "@/lib/social-plan";
import { OFFER_SPIRITS, sofiaDate, weekOfDate, type CalendarSeed, type MonthCalendar, type MonthInputs } from "@/lib/social-calendar";

type Props = {
  month: string;
  prevMonth: string;
  nextMonth: string;
  monthLabel: string;
  plan: ContentPlan | null;
  knownMonths: string[];
  events: Array<{ day: number; name: string; angle: string }>;
  calendar: MonthCalendar;
  inputs: MonthInputs;
  zodiacText: string;
};

const CHANNEL_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok" };
const KIND_LABEL: Record<string, string> = { photo: "Снимка", video: "Видео (Reel)", carousel: "Карусел" };

function fmtRange(from: string, to: string): string {
  const f = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("bg-BG", { timeZone: "UTC", day: "numeric", month: "long" });
  return `${f(from)} до ${f(to)}`;
}

function fmtSlot(iso: string): string {
  return new Date(iso).toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", weekday: "long", day: "numeric", month: "long" }) +
    ", " + new Date(iso).toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" });
}

export function PlanView({ month, prevMonth, nextMonth, monthLabel, plan, knownMonths, events, calendar, inputs, zodiacText }: Props) {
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

  // Slots grouped by the calendar's Monday-to-Sunday weeks; every week of the
  // scheme is shown, including the ones still waiting for DrinkBring.
  const byWeek = React.useMemo(() => {
    const map = new Map<number, PlanSlot[]>();
    (plan?.slots ?? []).forEach((s) => {
      const week = weekOfDate(calendar, sofiaDate(s.slot_at)) ?? 1;
      map.set(week, [...(map.get(week) ?? []), s]);
    });
    return calendar.weeks.map((w) => [w, map.get(w.week) ?? []] as const);
  }, [plan, calendar]);

  const seedAt = React.useMemo(() => new Map(calendar.seeds.map((s) => [new Date(s.slot_at).toISOString(), s])), [calendar]);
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

      <InputsPanel key={month} month={month} calendar={calendar} inputs={inputs} zodiacText={zodiacText} onSaved={() => router.refresh()} />

      {!plan ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Icons.calendar}
              title={`Още няма план за ${monthLabel}`}
              description={`Натисни „Направи план“. Отнема около минута: агентът взима седемте най-нови продукта, една новина от дайджеста, подаръци за зодия ${calendar.sign.name} и двойните оферти, които сте попълнили горе, и пише текстовете по схемата.`}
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

          {byWeek.map(([w, slots]) => {
            const t = themeFor(w.week);
            return (
              <section key={w.week} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="text-[15px] font-semibold">Седмица {w.week}: {w.title}</h2>
                  <span className="text-[12px] text-cream-faint">{fmtRange(w.from, w.to)}</span>
                </div>
                <p className="text-[12px] text-cream-muted">{t?.why || w.description}</p>
                {!w.defined && slots.length === 0 ? (
                  <Card className="border-dashed">
                    <CardContent className="py-4 text-[13px] text-cream-muted">
                      Тази седмица ще се уточни от DrinkBring. Агентът не пуска нищо, докато не кажете какво да има.
                      {inputs.week4_note ? <span className="mt-1 block text-cream"><span className="font-semibold">Ваша бележка:</span> {inputs.week4_note}</span> : null}
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {slots.map((s) => <SlotCard key={s.id} slot={s} seed={seedAt.get(new Date(s.slot_at).toISOString())} onDrafted={() => router.refresh()} />)}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function SlotCard({ slot, seed, onDrafted }: { slot: PlanSlot; seed?: CalendarSeed; onDrafted: () => void }) {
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
            {seed ? <Badge tone="brass">{seed.label}</Badge> : null}
            <Badge tone={slot.kind === "video" ? "info" : "neutral"}>{KIND_LABEL[slot.kind] ?? slot.kind}</Badge>
            {slot.channels.map((c) => <Badge key={c} tone="neutral">{CHANNEL_LABEL[c] ?? c}</Badge>)}
          </div>
          <span className="text-[11.5px] text-cream-faint">{fmtSlot(slot.slot_at)}</span>
        </div>
        <div>
          <p className="text-[14px] font-semibold">{slot.product_name ?? "Продукт по избор"}</p>
          {slot.audience ? <p className="text-[11.5px] text-cream-faint">За: {slot.audience}</p> : null}
          {seed?.angle ? <p className="text-[11.5px] text-cream-faint">Ъгъл: {seed.angle}</p> : null}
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

/**
 * What the calendar waits for from DrinkBring: the week 2 zodiac description
 * (kept per sign), the week 3 double offers and a note for week 4. Saved to
 * app_settings; the next "Нов план" uses them. Nothing is published here.
 */
function InputsPanel({ month, calendar, inputs, zodiacText, onSaved }: { month: string; calendar: MonthCalendar; inputs: MonthInputs; zodiacText: string; onSaved: () => void }) {
  const [offers, setOffers] = React.useState(inputs.offers);
  const [note, setNote] = React.useState(inputs.week4_note);
  const [zodiac, setZodiac] = React.useState(zodiacText);
  const [state, setState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const missing = [
    !zodiacText ? `описание на зодия ${calendar.sign.name}` : null,
    ...inputs.offers.map((o, k) => (o.bottles ? null : `оферта ${OFFER_SPIRITS[k]?.label ?? k + 1}`)),
  ].filter(Boolean);

  async function save() {
    setState("saving");
    try {
      const res = await fetch("/api/social/plan/inputs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: month.slice(0, 7), offers, week4_note: note, zodiac: { key: calendar.sign.key, text: zodiac } }),
      });
      if (!res.ok) { setState("error"); return; }
      setState("saved");
      onSaved();
    } catch {
      setState("error");
    }
  }

  return (
    <Card>
      <details open={missing.length > 0}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-5 py-4">
          <span className="text-[14px] font-semibold">Какво чака от DrinkBring</span>
          <span className={cn("text-[12px]", missing.length ? "text-warning" : "text-success")}>{missing.length ? `Липсва: ${missing.join(", ")}` : "Всичко е попълнено"}</span>
        </summary>
        <CardContent className="flex flex-col gap-5 pb-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="zodiac-text" className="text-[13px] font-semibold">Седмица 2: описание на зодия {calendar.sign.name}</label>
            <p className="text-[11.5px] text-cream-faint">Пише го Александра. Пази се към зодията и важи и за следващите години. Ако е празно, агентът пише само общи неща за зодията.</p>
            <Textarea id="zodiac-text" value={zodiac} onChange={(e) => setZodiac(e.target.value)} placeholder={`Какви са хората от зодия ${calendar.sign.name}, какво обичат, какъв подарък им подхожда...`} />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-semibold">Седмица 3: двойни оферти</span>
            <p className="text-[11.5px] text-cream-faint">Всеки месец Александра и Адам казват кои две бутилки влизат в комплекта и на каква цена. Промоцията в сайта я пускате вие, агентът само пише поста. Понеделник е вино, сряда водка, петък уиски. Ако някоя оферта е празна, за нея няма пост.</p>
            {offers.map((o, k) => (
              <div key={k} className="grid gap-2 sm:grid-cols-[1fr_160px]">
                <Input aria-label={`Оферта ${OFFER_SPIRITS[k]?.label}: бутилки`} value={o.bottles} placeholder={`Оферта ${OFFER_SPIRITS[k]?.label}: ${OFFER_SPIRITS[k]?.example}`} onChange={(e) => setOffers(offers.map((x, i) => (i === k ? { ...x, bottles: e.target.value } : x)))} />
                <Input aria-label={`Оферта ${OFFER_SPIRITS[k]?.label}: цена`} value={o.price} placeholder="Цена, напр. 39,90 €" onChange={(e) => setOffers(offers.map((x, i) => (i === k ? { ...x, price: e.target.value } : x)))} />
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="week4-note" className="text-[13px] font-semibold">Седмица 4: какво искате да има</label>
            <p className="text-[11.5px] text-cream-faint">Още не е решено. Ако имате идея, напишете я тук. Агентът не пуска постове за тази седмица, докато не я включим в схемата.</p>
            <Textarea id="week4-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Например: седмица на виното или оферти за празниците" />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            {state === "saved" ? <span className="text-[12px] text-success">Запазено. Натисни „Нов план“, за да влезе в текстовете.</span> : null}
            {state === "error" ? <span role="alert" className="text-[12px] text-danger">Не се запази. Опитай пак.</span> : null}
            <Button size="sm" onClick={save} disabled={state === "saving"}>
              {state === "saving" ? <Icons.loader className="animate-spin" /> : <Icons.check />} Запази
            </Button>
          </div>
        </CardContent>
      </details>
    </Card>
  );
}
