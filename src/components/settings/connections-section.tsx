/**
 * Настройки → Връзки: the card. Server side: runs the checks, then hands the
 * results (no keys) to connections-list.tsx. Streamed, so a slow service does
 * not hold up the rest of the settings page.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectionsList } from "@/components/settings/connections-list";
import { getConnections } from "@/lib/connections";
import { CONNECTIONS } from "@/lib/connections-info";
import { ownKeysReady } from "@/lib/own-keys";

const INTRO = "Всичко външно, с което работи таблото. Проверява се при всяко отваряне на страницата.";

function Frame({ chip, children }: { chip: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card id="connections" className="scroll-mt-20 overflow-hidden" aria-labelledby="connections-h">
      <CardHeader className="border-b border-line">
        <div className="min-w-0">
          <CardTitle id="connections-h" className="text-base">
            Връзки
          </CardTitle>
          <p className="mt-1 text-xs text-cream-muted">{INTRO}</p>
        </div>
        {chip}
      </CardHeader>
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  );
}

export async function ConnectionsSection({ isOwner }: { isOwner: boolean }) {
  const views = await getConnections(isOwner);
  const canSave = await ownKeysReady();
  const broken = views.filter((v) => v.status === "error").length;
  const attention = views.filter((v) => v.status === "attention").length;
  const bad = broken + attention;
  const Icon = bad ? Icons.info : Icons.check;
  return (
    <Frame
      chip={
        <span
          className={
            broken
              ? "inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-danger"
              : bad
                ? "inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-warning"
                : "inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-success"
          }
        >
          <Icon className="size-3.5" aria-hidden />
          {bad ? `${bad} за поглеждане` : "Няма проблеми"}
        </span>
      }
    >
      <ConnectionsList views={views} canManage={isOwner} canSave={canSave} />
      <p className="border-t border-line px-4 py-3 text-[11px] leading-relaxed text-cream-faint sm:px-5">
        {isOwner
          ? canSave
            ? "Без собствен ключ таблото ползва ключа от сървъра. Собствен се слага само ако искаш сметката да е твоя или ако нещо спре. Базата данни (Supabase), хостингът (Vercel) и кодът (GitHub) се сменят само от програмист."
            : "Смяната на ключове още не е включена: трябва веднъж да се пусне файлът db/060."
          : "Ключовете се сменят само от собственик."}
      </p>
    </Frame>
  );
}

export function ConnectionsSkeleton() {
  return (
    <Frame chip={<span className="shrink-0 text-xs text-cream-faint">Проверявам</span>}>
      <div role="status" aria-label="Проверявам връзките" className="grid grid-cols-1 gap-4 p-4 sm:p-5 md:grid-cols-2">
        {CONNECTIONS.map((c) => (
          <Skeleton key={c.id} className="h-16" />
        ))}
      </div>
    </Frame>
  );
}
