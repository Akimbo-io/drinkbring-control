import { PageHeader } from "@/components/ui/sectiontitle";
import { LogFeed } from "@/components/log/log-feed";
import { getAuditLog } from "@/lib/audit-log";
import { isLivePushEnabled } from "@/lib/push";

export const dynamic = "force-dynamic";

export default async function LogPage() {
  const entries = await getAuditLog(100);
  const liveEnabled = isLivePushEnabled();

  return (
    <>
      <PageHeader
        eyebrow="История"
        title="Дневник"
        description="Какво се промени, кога и от кого. Всяка промяна на живо може да бъде върната."
      />
      <LogFeed entries={entries} liveEnabled={liveEnabled} />
    </>
  );
}
