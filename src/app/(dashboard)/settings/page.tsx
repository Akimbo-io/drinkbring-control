import { PageHeader, SectionLabel } from "@/components/ui/sectiontitle";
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

type IntegrationStatus = "connected" | "pending" | "missing";

const statusMeta: Record<
  IntegrationStatus,
  { tone: "success" | "warning" | "neutral"; label: string }
> = {
  connected: { tone: "success", label: "Свързан" },
  pending: { tone: "warning", label: "Чака ключ" },
  missing: { tone: "neutral", label: "Не свързан" },
};

const integrations: {
  key: string;
  name: string;
  meta: string;
  icon: keyof typeof Icons;
  status: IntegrationStatus;
  description: string;
}[] = [
  {
    key: "cloudcart",
    name: "CloudCart",
    meta: "drinkbring.com",
    icon: "bag",
    status: "pending",
    description: "Активен push на каталог и наличности.",
  },
  {
    key: "gmail",
    name: "Gmail на Пламен",
    meta: "OAuth, read + send",
    icon: "mail",
    status: "missing",
    description: "Категоризация и автоматични чернови.",
  },
  {
    key: "anthropic",
    name: "Anthropic",
    meta: "Описания, копи, преводи",
    icon: "sparkles",
    status: "connected",
    description: "Claude 4.7 за дълги описания и тон.",
  },
  {
    key: "openai",
    name: "OpenAI",
    meta: "Резерв за бързи задачи",
    icon: "zap",
    status: "connected",
    description: "GPT за бързи преводи и категоризация.",
  },
  {
    key: "instagram",
    name: "Instagram Graph",
    meta: "@drinkbring",
    icon: "image",
    status: "pending",
    description: "Публикуване и инсайтс.",
  },
  {
    key: "facebook",
    name: "Facebook Pages",
    meta: "DrinkBring.com",
    icon: "users",
    status: "missing",
    description: "Публикуване и реклами по-късно.",
  },
  {
    key: "tiktok",
    name: "TikTok Business",
    meta: "@drinkbring",
    icon: "playCircle",
    status: "missing",
    description: "Видеа и автоматично качване.",
  },
  {
    key: "supabase",
    name: "Supabase",
    meta: "drinkbring-prod",
    icon: "database",
    status: "connected",
    description: "База данни и RLS политики.",
  },
];

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Настройки"
        title="Връзки и достъп"
        description="Свържи CloudCart, Gmail и платените канали тук. Ключовете се пазят само на сървъра."
        actions={
          <Button variant="secondary" size="sm">
            <Icons.refresh /> Тествай всички
          </Button>
        }
      />

      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Магазин и каталог</CardTitle>
              <CardDescription>Source-of-truth</CardDescription>
            </div>
            <Icons.bag className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) =>
                ["cloudcart", "supabase"].includes(i.key),
              )
              .map((i) => (
                <IntegrationRow key={i.key} i={i} />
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
                <IntegrationRow key={i.key} i={i} />
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Поща</CardTitle>
              <CardDescription>Личен агент за Пламен</CardDescription>
            </div>
            <Icons.inbox className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) => i.key === "gmail")
              .map((i) => (
                <IntegrationRow key={i.key} i={i} />
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Социални канали</CardTitle>
              <CardDescription>Публикуване и инсайтс</CardDescription>
            </div>
            <Icons.share className="text-brass size-5" />
          </CardHeader>
          <CardContent className="space-y-2">
            {integrations
              .filter((i) =>
                ["instagram", "facebook", "tiktok"].includes(i.key),
              )
              .map((i) => (
                <IntegrationRow key={i.key} i={i} />
              ))}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Екип</CardTitle>
            <CardDescription>Достъп с RLS политики</CardDescription>
          </div>
          <Icons.users className="text-brass size-5" />
        </CardHeader>
        <CardContent className="space-y-2">
          <SectionLabel>Активни членове</SectionLabel>
          {[
            { name: "Фрина", role: "Owner", email: "frina@drinkbring.com" },
            { name: "Пламен", role: "Manager", email: "plamen@drinkbring.com" },
            { name: "Михаела", role: "Catalog", email: "mihaela@drinkbring.com" },
          ].map((u) => (
            <div
              key={u.email}
              className="flex items-center justify-between rounded-md border border-line bg-surface/40 p-3"
            >
              <div className="flex items-center gap-3">
                <div className="size-8 rounded-full bg-gradient-to-br from-brass to-brass-strong grid place-items-center text-ink text-xs font-semibold">
                  {u.name[0]}
                </div>
                <div>
                  <div className="text-sm text-cream">{u.name}</div>
                  <div className="text-[11px] text-cream-faint">{u.email}</div>
                </div>
              </div>
              <Badge tone="brass">{u.role}</Badge>
            </div>
          ))}
          <Button variant="ghost" size="sm" className="w-full mt-2">
            <Icons.plus /> Покани член
          </Button>
        </CardContent>
      </Card>
    </>
  );
}

function IntegrationRow({
  i,
}: {
  i: {
    key: string;
    name: string;
    meta: string;
    icon: keyof typeof Icons;
    status: IntegrationStatus;
    description: string;
  };
}) {
  const Icon = Icons[i.icon];
  const status = statusMeta[i.status];
  return (
    <div className="rounded-md border border-line bg-surface/40 p-3 hover:bg-surface-2/60 transition-colors">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-md bg-brass/10 border border-brass/30 p-2">
            <Icon className="size-4 text-brass" />
          </div>
          <div className="min-w-0">
            <div className="text-sm text-cream">{i.name}</div>
            <div className="text-[11px] text-cream-faint">{i.meta}</div>
          </div>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <p className="text-xs text-cream-faint mt-2 leading-relaxed">
        {i.description}
      </p>
      <div className="mt-2 flex justify-end">
        {i.status === "connected" ? (
          <Button variant="ghost" size="sm">
            <Icons.cog /> Настрой
          </Button>
        ) : (
          <Button size="sm" variant="secondary">
            <Icons.link /> Свържи
          </Button>
        )}
      </div>
    </div>
  );
}
