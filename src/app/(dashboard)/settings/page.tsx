import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import {
  getIntegrationStatuses,
  type IntegrationStatus,
} from "@/lib/integrations";
import { ResyncButton } from "@/components/settings/resync-button";
import { getCurrentProfile } from "@/lib/auth";
import { getMembers, type Member } from "@/lib/members";
import { MembersManager } from "@/components/settings/members-manager";
import { LiveModeCard } from "@/components/settings/live-mode-card";
import { isLiveMode, isAutonomousBlogEnabled } from "@/lib/app-settings";
import { ProductWindowCard } from "@/components/settings/product-window-card";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import { ClaudeConnectorCard } from "@/components/settings/claude-connector-card";
import { listMcpTokens } from "@/lib/mcp/token-store";

const statusMeta: Record<
  IntegrationStatus,
  {
    tone: "success" | "warning" | "danger" | "neutral";
    label: string;
    /** Health dot fill · colour is never the only signal (icon + badge too). */
    dot: string;
    healthy: boolean;
  }
> = {
  connected:   { tone: "success", label: "Свързан",        dot: "bg-success", healthy: true },
  key_present: { tone: "neutral", label: "Ключ наличен",   dot: "bg-success", healthy: true },
  configured:  { tone: "warning", label: "Чака свързване", dot: "bg-warning", healthy: false },
  missing:     { tone: "neutral", label: "Липсва ключ",    dot: "bg-cream-faint", healthy: false },
  error:       { tone: "danger",  label: "Грешка",         dot: "bg-danger", healthy: false },
};

const integrations: {
  key: string;
  name: string;
  meta: string;
  icon: keyof typeof Icons;
  description: string;
}[] = [
  {
    key: "cloudcart",
    name: "CloudCart",
    meta: "drinkbring.com",
    icon: "bag",
    description:
      "Каталогът и наличностите идват оттук. AI-описанията се публикуват обратно само след твое одобрение.",
  },
  {
    key: "supabase",
    name: "Supabase",
    meta: "вътрешна база данни",
    icon: "database",
    description: "Тук се пазят продуктите, цените и настройките на таблото.",
  },
  {
    key: "anthropic",
    name: "Anthropic",
    meta: "Claude · описания, текстове, преводи",
    icon: "sparkles",
    description: "Експертен тон на български за каталога.",
  },
  {
    key: "openai",
    name: "OpenAI",
    meta: "Резерв за бързи задачи",
    icon: "zap",
    description: "GPT за бързи преводи и категоризация.",
  },
  {
    key: "buffer",
    name: "Buffer",
    meta: "FB · IG · TikTok",
    icon: "share",
    description:
      "Публикуване във всички канали през един общ ключ. Каналите се свързват в publish.buffer.com.",
  },
];

export default async function SettingsPage() {
  const [statuses, profile, members, liveMode, autonomousBlog, windowMonths] = await Promise.all([
    getIntegrationStatuses(),
    getCurrentProfile(),
    getMembers(),
    isLiveMode(),
    isAutonomousBlogEnabled(),
    getProductWindowMonths(),
  ]);
  const isOwner = profile?.role === "owner" && profile.active;
  // Claude links are owner-managed; workers never receive the list.
  const mcpTokens = isOwner ? await listMcpTokens().catch(() => []) : [];
  const connectorMembers = members
    .filter((m) => m.active)
    .map((m) => ({ userId: m.userId, name: m.displayName ?? m.email ?? "без име", email: m.email }));

  // ── Real health roll-up from the live integration checks ─────────────────
  const checks = integrations.map((i) => {
    const check = statuses.get(i.key);
    const status: IntegrationStatus = check?.status ?? "missing";
    return { i, check, status, meta: statusMeta[status] };
  });
  const total = checks.length;
  const healthy = checks.filter((c) => c.meta.healthy).length;
  const attention = total - healthy;
  const allHealthy = attention === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Настройки"
        title="Състояние и настройки"
        description="Състоянието на връзките на таблото (магазин, AI и социални канали) и кой има достъп. Ключовете се пазят само на сървъра."
      />

      {/* ===================== MODE (test vs live) ===================== */}
      <LiveModeCard
        initialEnabled={liveMode}
        canManage={!!isOwner}
        autonomousBlogOn={autonomousBlog}
      />

      {/* ===================== BOTS: recent-product window ===================== */}
      <ProductWindowCard initialMonths={windowMonths} canManage={!!isOwner} />

      {/* ===================== HEALTH PANEL ===================== */}
      <Card
        className="overflow-hidden"
        aria-labelledby="health-h"
      >
        <CardHeader className="border-b border-line">
          <div className="flex items-center gap-3.5">
            <span
              className={
                allHealthy
                  ? "rounded-lg border border-success/30 bg-success/10 p-2.5 text-success"
                  : "rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-warning"
              }
            >
              <Icons.gauge className="size-5" />
            </span>
            <div>
              <CardTitle id="health-h" className="text-base">
                Състояние на системата
              </CardTitle>
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-success">
                  <Icons.check className="size-3.5" aria-hidden />
                  <span className="tabular-nums">
                    {healthy} от {total} връзки наред
                  </span>
                </span>
                {attention > 0 ? (
                  <>
                    <span className="text-line-strong" aria-hidden>
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                      <Icons.info className="size-3.5" aria-hidden />
                      <span className="tabular-nums">
                        {attention === 1
                          ? "1 изисква внимание"
                          : `${attention} изискват внимание`}
                      </span>
                    </span>
                  </>
                ) : null}
              </div>
            </div>
            <span className="ml-auto hidden text-[11px] text-cream-faint sm:block">
              Проверено при отварянето на страницата
            </span>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ul className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x">
            {checks.map(({ i, check, status, meta }) => {
              const Icon = Icons[i.icon];
              return (
                <li
                  key={i.key}
                  className="flex items-start gap-3 px-4 py-3 sm:px-5"
                >
                  <span
                    aria-hidden
                    className={`mt-2 size-2 shrink-0 rounded-full ${meta.dot}`}
                  />
                  <span className="mt-0.5 shrink-0 rounded-md border border-brass/30 bg-brass/10 p-2 text-brass">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-cream">
                      {i.name}
                      <span className="ml-2 text-[11px] font-normal text-cream-faint">
                        {i.meta}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-cream-faint">
                      {check?.detail ?? "няма проверка за тази връзка"}
                    </span>
                    {check?.techDetail ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer py-3 -my-3 text-[11px] text-cream-faint/70 hover:text-cream-faint">
                          технически детайли
                        </summary>
                        <p className="mt-1 break-all text-[11px] font-mono text-cream-faint/80">
                          {check.techDetail}
                        </p>
                      </details>
                    ) : null}
                    {i.key === "cloudcart" && status === "connected" ? (
                      <span className="mt-2.5 flex">
                        <ResyncButton />
                      </span>
                    ) : null}
                    {status === "configured" ||
                    status === "missing" ||
                    status === "error" ? (
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        <Button asChild size="sm" variant="secondary">
                          <a href={requestHref(i.name)}>
                            <Icons.mail /> Поискай свързване
                          </a>
                        </Button>
                        <span className="text-[11px] text-cream-faint">
                          {status === "missing"
                            ? "Ключът се добавя от техническия екип."
                            : "Свързването се прави от техническия екип."}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <Badge tone={meta.tone} className="ml-auto shrink-0 self-start">
                    {meta.tone === "success" ? (
                      <Icons.check className="size-3" aria-hidden />
                    ) : meta.tone === "warning" || meta.tone === "danger" ? (
                      <Icons.info className="size-3" aria-hidden />
                    ) : null}
                    {meta.label}
                  </Badge>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* ===================== QUIET SETTINGS ===================== */}
      <div className="flex items-baseline gap-2.5 px-0.5">
        <h2 className="display text-lg font-medium text-cream">Достъп</h2>
        <span className="text-xs text-cream-faint">кой работи по таблото</span>
      </div>

      {/* ── Екип ─────────────────────────────────────────────────────────── */}
      <Card aria-labelledby="team-h">
        <CardHeader>
          <div>
            <CardTitle id="team-h">Екип</CardTitle>
            <CardDescription>
              {isOwner
                ? "Добавяй членове, задавай роли и спирай достъп."
                : "Кой има достъп до таблото."}
            </CardDescription>
          </div>
          <Icons.users className="size-5 text-brass" />
        </CardHeader>
        <CardContent>
          {profile == null ? (
            <div className="rounded-md border border-dashed border-line bg-surface/40 p-6 text-center">
              <Icons.users className="mx-auto mb-2 size-6 text-cream-faint" />
              <div className="text-sm text-cream">
                Екипният достъп още не е активиран
              </div>
              <p className="mx-auto mt-1 max-w-xs text-xs text-cream-faint">
                След прилагане на миграция db/033 тук се появяват членовете и
                техните роли.
              </p>
            </div>
          ) : isOwner ? (
            <MembersManager members={members} currentUserId={profile.userId} />
          ) : (
            <TeamRoster members={members} currentUserId={profile.userId} />
          )}
        </CardContent>
      </Card>

      {/* ── Връзка с Claude ──────────────────────────────────────────────── */}
      <ClaudeConnectorCard
        canManage={!!isOwner}
        members={connectorMembers}
        initialTokens={mcpTokens}
      />
    </div>
  );
}

/** Read-only team list for workers (they see who's on the team, not controls). */
function TeamRoster({
  members,
  currentUserId,
}: {
  members: Member[];
  currentUserId: string;
}) {
  if (members.length === 0) {
    return (
      <p className="text-xs text-cream-faint">Все още няма добавени членове.</p>
    );
  }
  return (
    <ul className="divide-y divide-line/60">
      {members.map((m) => (
        <li
          key={m.userId}
          className="flex items-center justify-between gap-3 py-2.5"
        >
          <div className="min-w-0">
            <div className="truncate text-sm text-cream">
              {m.displayName ?? m.email ?? "няма име"}
              {m.userId === currentUserId ? (
                <span className="ml-1.5 text-[11px] text-cream-faint">(ти)</span>
              ) : null}
            </div>
            <div className="truncate font-mono text-[11px] text-cream-faint">
              {m.email ?? "без имейл"}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge tone={m.role === "owner" ? "info" : "neutral"}>
              {m.role === "owner" ? "собственик" : "работник"}
            </Badge>
            {!m.active ? <Badge tone="neutral">спрян</Badge> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** mailto до техническия екип (единственото реално действие при прекъсната връзка). */
function requestHref(name: string): string {
  const subject = encodeURIComponent(`DrinkBring: свързване на ${name}`);
  const body = encodeURIComponent(`Моля, свържете ${name} за таблото.`);
  return `mailto:?subject=${subject}&body=${body}`;
}
