/**
 * /requests — every change request the team filed, newest first, with the
 * status Anchor gave it. Filter by status via ?status=open|new|accepted|...
 */
import Link from "next/link";
import { PageHeader } from "@/components/ui/sectiontitle";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty";
import { Icons } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { getRequester, KIND_LABEL, listRequests, STATUS_LABEL, STATUS_TONE, type RequestStatus } from "@/lib/change-requests";

export const dynamic = "force-dynamic";

const FILTERS: Array<{ key: RequestStatus | "open" | "all"; label: string }> = [
  { key: "open", label: "Отворени" },
  { key: "new", label: "Нови" },
  { key: "in_progress", label: "В работа" },
  { key: "done", label: "Готови" },
  { key: "rejected", label: "Отказани" },
  { key: "all", label: "Всички" },
];

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const filter = (FILTERS.find((f) => f.key === sp.status)?.key ?? "open") as RequestStatus | "open" | "all";
  const [requests, who] = await Promise.all([
    listRequests({ status: filter === "all" ? undefined : filter, limit: 200 }),
    getRequester(),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Екип"
        title="Заявки"
        description={who?.isAnchor
          ? "Какво иска екипът на DrinkBring. Приемаш, отказваш или пускаш в работа, с бележка, която те виждат. Нищо не влиза в системата без решение тук."
          : "Грешки, промени и идеи от екипа. Anchor преглежда всяка заявка и пише какво решава, преди нещо да влезе в системата. Бутонът „Заяви промяна“ долу вдясно работи от всеки екран."}
      />
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={`/requests?status=${f.key}`}
            className={cn(
              "rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors",
              filter === f.key ? "border-brass bg-brass/10 text-cream" : "border-line text-cream-muted hover:text-cream",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>
      {requests.length === 0 ? (
        <Card><CardContent><EmptyState icon={Icons.chat} title="Няма заявки тук" description="Когато някой от екипа поиска промяна, тя се появява в този списък." /></CardContent></Card>
      ) : (
        <div className="flex flex-col gap-2">
          {requests.map((r) => (
            <Link key={r.id} href={`/requests/${r.id}`} className="block rounded-xl border border-line bg-surface p-4 transition-colors hover:border-brass/50">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={r.kind === "bug" ? "danger" : r.kind === "idea" ? "info" : "neutral"}>{KIND_LABEL[r.kind]}</Badge>
                <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                {r.priority === "high" ? <Badge tone="warning">спешно</Badge> : null}
                <span className="ml-auto text-[11.5px] text-cream-faint">№ {r.id} · {new Date(r.created_at).toLocaleDateString("bg-BG")}</span>
              </div>
              <p className="mt-2 text-[14px] font-semibold">{r.title}</p>
              <p className="line-clamp-2 text-[12.5px] text-cream-muted">{r.voice_transcript ?? r.body}{r.voice_url ? " · гласова бележка" : ""}</p>
              <p className="mt-1 text-[11.5px] text-cream-faint">
                {r.author_name ?? r.author_email ?? "член на екипа"}{r.page_path ? ` · ${r.page_path}` : ""}{r.decision_note ? " · има отговор" : ""}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
