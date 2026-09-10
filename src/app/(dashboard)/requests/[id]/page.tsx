import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/sectiontitle";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { RequestTriage, VoicePlayback } from "@/components/requests/request-triage";
import { getRequest, getRequester, KIND_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/change-requests";

export const dynamic = "force-dynamic";

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rid = Number(id);
  if (!Number.isFinite(rid)) notFound();
  const [data, who] = await Promise.all([getRequest(rid), getRequester()]);
  if (!data) notFound();
  const { request: r, comments } = data;

  return (
    <div className="flex flex-col gap-5">
      <Link href="/requests" className="inline-flex items-center gap-1 text-[12px] text-cream-faint hover:text-cream"><Icons.chevronLeft className="size-3.5" /> Всички заявки</Link>
      <PageHeader
        eyebrow="Заявка"
        title={r.title}
        description={`${KIND_LABEL[r.kind]} от ${r.author_name ?? r.author_email ?? "член на екипа"}, ${new Date(r.created_at).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", dateStyle: "long", timeStyle: "short" })}`}
        actions={<div className="flex items-center gap-2"><Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>{r.priority === "high" ? <Badge tone="warning">спешно</Badge> : null}</div>}
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-line bg-surface p-4">
            {r.body !== "(гласова бележка)" ? <p className="whitespace-pre-line text-[14px] leading-relaxed">{r.body}</p> : null}
            {r.voice_url ? <VoicePlayback url={r.voice_url} transcript={r.voice_transcript} /> : null}
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-[12px] text-cream-faint">
              {r.page_path ? <Link href={r.page_path} className="inline-flex items-center gap-1 hover:text-cream"><Icons.external className="size-3.5" /> {r.page_title || r.page_path}</Link> : null}
              {r.screenshot_url ? <a href={r.screenshot_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-cream"><Icons.image className="size-3.5" /> Снимка на екрана</a> : null}
              <span>№ {r.id}</span>
            </div>
          </div>
          {r.screenshot_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.screenshot_url} alt="Снимка на екрана към заявката" className="max-h-[420px] w-auto rounded-xl border border-line object-contain" />
          ) : null}
        </div>
        <RequestTriage request={r} comments={comments} isAnchor={!!who?.isAnchor} />
      </div>
    </div>
  );
}
