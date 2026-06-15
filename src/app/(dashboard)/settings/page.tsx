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

const statusMeta: Record<
  IntegrationStatus,
  { tone: "success" | "warning" | "danger" | "neutral"; label: string }
> = {
  connected:   { tone: "success", label: "Свързан" },
  key_present: { tone: "neutral", label: "Ключ наличен" },
  configured:  { tone: "warning", label: "Чака свързване" },
  missing:     { tone: "neutral", label: "Липсва ключ" },
  error:       { tone: "danger",  label: "Грешка" },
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
    key: "gmail",
    name: "Gmail на Пламен",
    meta: "Четене и изпращане след еднократно свързване",
    icon: "mail",
    description: "Категоризация и автоматични чернови.",
  },
  {
    key: "anthropic",
    name: "Anthropic",
    meta: "Claude — описания, текстове, преводи",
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
    meta: "FB · IG · TikTok · YouTube",
    icon: "share",
    description:
      "Публикуване във всички канали през един общ ключ. Каналите се свързват в publish.buffer.com.",
  },
  {
    key: "supabase",
    name: "Supabase",
    meta: "вътрешна база данни",
    icon: "database",
    description: "Тук се пазят продуктите, цените и настройките на таблото.",
  },
];

export default async function SettingsPage() {
  const [statuses, profile, members] = await Promise.all([
    getIntegrationStatuses(),
    getCurrentProfile(),
    getMembers(),
  ]);
  const isOwner = profile?.role === "owner" && profile.active;
  return (
    <>
      <div>
        <PageHeader
          eyebrow="Настройки"
          title="Връзки и достъп"
          description="Тук виждаш състоянието на връзките на таблото — магазин, AI и социални канали. Ключовете се пазят само на сървъра."
        />
        <p className="text-xs text-cream-faint mt-3">
          Статусите се проверяват при всяко отваряне на страницата.
        </p>
      </div>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Магазин и каталог</CardTitle>
              <CardDescription>Основен източник на каталога</CardDescription>
            </div>
            <Icons.bag className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) =>
                ["cloudcart", "supabase"].includes(i.key),
              )
              .map((i) => (
                <IntegrationRow key={i.key} i={i} check={statuses.get(i.key)} />
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>AI и автоматизация</CardTitle>
              <CardDescription>Описания, преводи, отговори</CardDescription>
            </div>
            <Icons.sparkles className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) => ["anthropic", "openai"].includes(i.key))
              .map((i) => (
                <IntegrationRow key={i.key} i={i} check={statuses.get(i.key)} />
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Социални канали</CardTitle>
              <CardDescription>Публикуване и статистики</CardDescription>
            </div>
            <Icons.share className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) => i.key === "buffer")
              .map((i) => (
                <IntegrationRow key={i.key} i={i} check={statuses.get(i.key)} />
              ))}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Екип</CardTitle>
            <CardDescription>
              {isOwner
                ? "Добавяй членове, задавай роли и спирай достъп"
                : "Кой има достъп до таблото"}
            </CardDescription>
          </div>
          <Icons.users className="text-brass size-5" />
        </CardHeader>
        <CardContent>
          {profile == null ? (
            <div className="rounded-md border border-dashed border-line bg-surface/40 p-6 text-center">
              <Icons.users className="size-6 text-cream-faint mx-auto mb-2" />
              <div className="text-sm text-cream">Екипният достъп още не е активиран</div>
              <p className="text-xs text-cream-faint mt-1 max-w-xs mx-auto">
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
    </>
  );
}

/** Read-only team list for workers — they see who's on the team, not controls. */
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
        <li key={m.userId} className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <div className="text-sm text-cream truncate">
              {m.displayName ?? m.email ?? "—"}
              {m.userId === currentUserId ? (
                <span className="ml-1.5 text-[11px] text-cream-faint">(ти)</span>
              ) : null}
            </div>
            <div className="text-[11px] text-cream-faint mono-num truncate">{m.email ?? "—"}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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

/** mailto до техническия екип — единственото реално действие при прекъсната връзка. */
function requestHref(name: string): string {
  const subject = encodeURIComponent(`DrinkBring: свързване на ${name}`);
  const body = encodeURIComponent(`Моля, свържете ${name} за таблото.`);
  return `mailto:?subject=${subject}&body=${body}`;
}

function IntegrationRow({
  i,
  check,
}: {
  i: {
    key: string;
    name: string;
    meta: string;
    icon: keyof typeof Icons;
    description: string;
  };
  check:
    | {
        status: IntegrationStatus;
        detail: string;
        techDetail?: string;
      }
    | undefined;
}) {
  const Icon = Icons[i.icon];
  const actualStatus: IntegrationStatus = check?.status ?? "missing";
  const meta = statusMeta[actualStatus];
  const needsHelp =
    actualStatus === "configured" ||
    actualStatus === "missing" ||
    actualStatus === "error";
  return (
    <div className="rounded-md border border-line bg-surface/40 p-3 hover:bg-surface-2/60 transition-colors">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-md bg-brass/10 border border-brass/30 p-2">
            <Icon className="size-4 text-brass" />
          </div>
          <div className="min-w-0">
            <div className="text-sm text-cream">{i.name}</div>
            <div className="text-[11px] text-cream-faint">{i.meta}</div>
          </div>
        </div>
        <Badge tone={meta.tone} className="shrink-0">{meta.label}</Badge>
      </div>
      <p className="text-xs text-cream-faint mt-2 leading-relaxed">
        {i.description}
      </p>
      {check?.detail ? (
        <p className="text-[11px] text-cream-faint/80 mt-1 mono-num">
          {check.detail}
        </p>
      ) : null}
      {check?.techDetail ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-[11px] text-cream-faint/70 hover:text-cream-faint">
            технически детайли
          </summary>
          <p className="text-[11px] text-cream-faint/80 mt-1 mono-num break-all">
            {check.techDetail}
          </p>
        </details>
      ) : null}
      {i.key === "cloudcart" && actualStatus === "connected" ? (
        <div className="mt-2 flex justify-end">
          <ResyncButton />
        </div>
      ) : null}
      {needsHelp ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-cream-faint">
            {actualStatus === "missing"
              ? "Ключът се добавя от техническия екип."
              : "Свързването се прави от техническия екип."}
          </span>
          <Button asChild size="sm" variant="secondary">
            <a href={requestHref(i.name)}>
              <Icons.mail /> Поискай свързване
            </a>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
