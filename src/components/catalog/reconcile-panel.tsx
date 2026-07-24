"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import type { ReconcileReport, ReconcileRow } from "@/lib/reconcile";

type Resp = {
  report: ReconcileReport;
  fileName: string;
  hasQuantity: boolean;
  liveVariants: number;
};

type State =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "done"; data: Resp };

type FilterKey = "all" | "price" | "oos" | "missing";

const eur = (n: number | null): string =>
  n == null
    ? "—"
    : `${n.toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/**
 * „Сверка": drop a Microinvest export, compare it against the live shop, and
 * read the price/stock drift. Upload → POST /api/catalog/reconcile → report.
 * Nothing is written back; this is a read-only check.
 */
export function ReconcilePanel() {
  const [state, setState] = React.useState<State>({ phase: "idle" });
  const [filter, setFilter] = React.useState<FilterKey>("all");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inFlight = React.useRef(false);

  const handleFile = React.useCallback(async (file: File) => {
    if (inFlight.current) return;
    if (!file.name.match(/\.(xls|xlsx)$/i)) {
      setState({ phase: "error", message: "Моля, качи .xls или .xlsx файл." });
      return;
    }
    inFlight.current = true;
    setFilter("all");
    setState({ phase: "loading" });
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/catalog/reconcile", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as Resp | { error: string };
      if (!res.ok || "error" in data) {
        throw new Error(("error" in data && data.error) || `HTTP ${res.status}`);
      }
      setState({ phase: "done", data });
    } catch (e) {
      setState({ phase: "error", message: (e as Error).message || "Непозната грешка" });
    } finally {
      inFlight.current = false;
      if (inputRef.current) inputRef.current.value = "";
    }
  }, []);

  const reset = () => {
    setState({ phase: "idle" });
    setFilter("all");
  };

  if (state.phase === "loading") {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm text-cream-muted">
          <Icons.loader className="size-4 animate-spin text-brass" />
          Сверяване с магазина… (четем всички цени и наличности от CloudCart)
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  }

  if (state.phase === "done") {
    return (
      <ReconcileReportView
        data={state.data}
        filter={filter}
        onFilter={setFilter}
        onReset={reset}
      />
    );
  }

  // idle / error → the dropzone
  return (
    <div className="space-y-3">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
        onDragOver={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line bg-ink-2/40 px-6 py-10 text-center transition-colors hover:border-brass/60 hover:bg-ink-2/70 focus-visible:border-brass focus-visible:outline-none cursor-pointer"
      >
        <Icons.upload className="size-7 text-cream-faint" />
        <p className="text-sm text-cream-muted">
          Плъзни файла от Microinvest тук или{" "}
          <span className="text-brass underline underline-offset-2">избери от устройството</span>
        </p>
        <p className="text-[11px] text-cream-faint">
          Свързваме по код и показваме разликите в цена и наличност. Нищо не се променя в магазина.
        </p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".xls,.xlsx"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
        }}
      />
      {state.phase === "error" ? (
        <p role="alert" className="text-xs text-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/* --- the report ---------------------------------------------------------- */

function ReconcileReportView({
  data,
  filter,
  onFilter,
  onReset,
}: {
  data: Resp;
  filter: FilterKey;
  onFilter: (f: FilterKey) => void;
  onReset: () => void;
}) {
  const { report, fileName, hasQuantity } = data;
  const s = report.summary;

  const rows = React.useMemo(() => {
    if (filter === "all") return report.rows;
    if (filter === "missing") return report.rows.filter((r) => r.issues.includes("missing"));
    if (filter === "price") return report.rows.filter((r) => r.issues.includes("price"));
    return report.rows.filter((r) => r.issues.includes("oos"));
  }, [report.rows, filter]);

  return (
    <div className="space-y-5">
      {/* header + reset */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm text-cream">
            <Icons.sheet className="mr-1.5 inline size-4 text-brass" aria-hidden />
            {fileName}
          </p>
          <p className="text-[11px] text-cream-faint tabular-nums">
            {s.total.toLocaleString("bg-BG")} продукта сверени · {s.matched.toLocaleString("bg-BG")} намерени в магазина
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={onReset}>
          <Icons.upload className="size-4" />
          Нов файл
        </Button>
      </div>

      {/* summary tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          tone="warning"
          icon={<Icons.tag className="size-4" />}
          value={s.priceDrift}
          label="Различна цена"
        />
        <StatTile
          tone="danger"
          icon={<Icons.alert className="size-4" />}
          value={s.outOfStock}
          label="Изчерпани онлайн"
        />
        <StatTile
          tone="neutral"
          icon={<Icons.eyeOff className="size-4" />}
          value={s.missing}
          label="Не са в магазина"
        />
        <StatTile
          tone="success"
          icon={<Icons.check className="size-4" />}
          value={s.inSync}
          label="Съвпадат"
        />
      </div>

      {!hasQuantity ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
          <Icons.info className="mt-0.5 size-3.5 shrink-0" />
          Файлът няма колона „Количество“, затова наличността не е сверена. Показани са само разликите в цената.
        </p>
      ) : null}

      {/* filter tabs */}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Филтър">
        <FilterTab active={filter === "all"} onClick={() => onFilter("all")} count={report.rows.length}>
          Всички разлики
        </FilterTab>
        <FilterTab active={filter === "price"} onClick={() => onFilter("price")} count={s.priceDrift}>
          Цена
        </FilterTab>
        <FilterTab active={filter === "oos"} onClick={() => onFilter("oos")} count={s.outOfStock}>
          Наличност
        </FilterTab>
        <FilterTab active={filter === "missing"} onClick={() => onFilter("missing")} count={s.missing}>
          Не са в магазина
        </FilterTab>
      </div>

      {/* table */}
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface py-12 text-center">
          <Icons.check className="size-6 text-success" />
          <p className="text-sm text-cream-muted">Няма разлики в тази група.</p>
        </div>
      ) : (
        <Table>
          <THead>
            <tr>
              <Th className="w-[64px]">Код</Th>
              <Th>Продукт</Th>
              <Th className="text-right">Цена (лист → онлайн)</Th>
              {hasQuantity ? <Th className="text-right">Наличност</Th> : null}
              <Th>Разлика</Th>
            </tr>
          </THead>
          <TBody>
            {rows.map((r, i) => (
              <ReportRow key={`${r.kod ?? "?"}-${i}`} row={r} showQty={hasQuantity} />
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}

function ReportRow({ row, showQty }: { row: ReconcileRow; showQty: boolean }) {
  const missing = row.issues.includes("missing");
  const priced = row.issues.includes("price");
  const oos = row.issues.includes("oos");
  const delta = row.priceDelta;

  return (
    <Tr>
      <Td className="font-mono text-xs text-cream-faint tabular-nums">{row.kod ?? "—"}</Td>
      <Td className="max-w-[280px]">
        <span className="block truncate text-cream" title={row.name}>
          {row.name}
        </span>
        {row.category ? (
          <span className="block truncate text-[11px] text-cream-faint">{row.category}</span>
        ) : null}
      </Td>
      <Td className="text-right tabular-nums whitespace-nowrap">
        <span className={priced ? "text-cream-faint line-through" : "text-cream"}>
          {eur(row.sheetPrice)}
        </span>
        {priced ? (
          <>
            <Icons.arrowRight className="mx-1 inline size-3 text-cream-faint" aria-hidden />
            <span className="font-medium text-cream">{eur(row.livePrice)}</span>
          </>
        ) : null}
      </Td>
      {showQty ? (
        <Td className="text-right tabular-nums whitespace-nowrap">
          <span className="text-cream-muted">{row.sheetQty ?? "—"}</span>
          <span className="text-cream-faint"> / </span>
          <span className={oos ? "font-semibold text-danger" : "text-cream-muted"}>
            {missing ? "—" : (row.liveQty ?? 0)}
          </span>
        </Td>
      ) : null}
      <Td>
        <span className="flex flex-wrap items-center gap-1">
          {oos ? <Badge tone="danger">Изчерпан онлайн</Badge> : null}
          {priced ? (
            <Badge tone="warning">
              {delta != null ? (
                <>
                  {delta > 0 ? (
                    <Icons.arrowUp className="size-3" />
                  ) : (
                    <Icons.arrowDown className="size-3" />
                  )}
                  {`${delta > 0 ? "+" : ""}${eur(delta)}`}
                </>
              ) : (
                "Цена"
              )}
            </Badge>
          ) : null}
          {missing ? <Badge tone="neutral">Не е в магазина</Badge> : null}
          {row.issues.includes("dupe") ? <Badge tone="info">Дублиран код</Badge> : null}
        </span>
      </Td>
    </Tr>
  );
}

function StatTile({
  tone,
  icon,
  value,
  label,
}: {
  tone: "warning" | "danger" | "neutral" | "success";
  icon: React.ReactNode;
  value: number;
  label: string;
}) {
  const toneCls = {
    warning: "text-warning",
    danger: "text-danger",
    neutral: "text-cream-muted",
    success: "text-success",
  }[tone];
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-3">
      <div className={`flex items-center gap-1.5 ${toneCls}`}>
        {icon}
        <span className="text-2xl font-semibold tabular-nums">{value.toLocaleString("bg-BG")}</span>
      </div>
      <p className="mt-1 text-[11px] text-cream-faint">{label}</p>
    </div>
  );
}

function FilterTab({
  active,
  onClick,
  count,
  children,
}: {
  active: boolean;
  onClick: () => void;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
        active
          ? "border-brass/40 bg-brass/10 text-brass"
          : "border-line bg-surface text-cream-muted hover:bg-surface-2 hover:text-cream"
      }`}
    >
      {children}
      <span className="tabular-nums text-[11px] opacity-70">{count.toLocaleString("bg-BG")}</span>
    </button>
  );
}
