import * as React from "react";
import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { ConnectionsSection, ConnectionsSkeleton } from "@/components/settings/connections-section";
import { getCurrentProfile } from "@/lib/auth";
import { getMembers, type Member } from "@/lib/members";
import { MembersManager } from "@/components/settings/members-manager";
import { LiveModeCard } from "@/components/settings/live-mode-card";
import { isLiveMode, isAutonomousBlogEnabled } from "@/lib/app-settings";
import { ProductWindowCard } from "@/components/settings/product-window-card";
import { getProductWindowMonths } from "@/lib/product-window-settings";

export default async function SettingsPage() {
  const [profile, members, liveMode, autonomousBlog, windowMonths] = await Promise.all([
    getCurrentProfile(),
    getMembers(),
    isLiveMode(),
    isAutonomousBlogEnabled(),
    getProductWindowMonths(),
  ]);
  const isOwner = profile?.role === "owner" && profile.active;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Настройки"
        title="Състояние и настройки"
        description="Режимът на таблото, връзките му с външни услуги и кой има достъп. Ключовете се пазят само на сървъра."
      />

      {/* ===================== MODE (test vs live) ===================== */}
      <LiveModeCard
        initialEnabled={liveMode}
        canManage={!!isOwner}
        autonomousBlogOn={autonomousBlog}
      />

      {/* ===================== BOTS: recent-product window ===================== */}
      <ProductWindowCard initialMonths={windowMonths} canManage={!!isOwner} />

      {/* ===================== CONNECTIONS ===================== */}
      <React.Suspense fallback={<ConnectionsSkeleton />}>
        <ConnectionsSection isOwner={!!isOwner} />
      </React.Suspense>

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
