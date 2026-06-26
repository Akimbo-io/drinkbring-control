import { PageHeader } from "@/components/ui/sectiontitle";
import { LogFeed } from "@/components/log/log-feed";
import { getActivityLog } from "@/lib/activity-log";
import { isLivePushEnabled } from "@/lib/push";

export const dynamic = "force-dynamic";

export default async function LogPage() {
  const entries = await getActivityLog(200);
  const liveEnabled = await isLivePushEnabled();

  return (
    <>
      <PageHeader
        eyebrow="История"
        title="Дневник"
        description="Какво се промени, кога и от кого. Всяко действие е записано срещу човека, който го е направил."
      />
      <LogFeed entries={entries} liveEnabled={liveEnabled} />
    </>
  );
}
