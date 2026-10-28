"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import {
  STOCK_RISK_LABEL,
  cloudcartAdminProductUrl,
  dashboardProductHref,
  filterRows,
  rowsToCsv,
  type ReconcileFilter,
  type ReconcileRow,
} from "@/lib/reconcile";
import type { StoredStockDiff } from "@/lib/stock-diff-store";

type Resp = StoredStockDiff & { saved?: boolean };

type State =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string; previous: Resp | null }
  | { phase: "done"; data: Resp };

const PAGE = 200;

const eur = (n: number | null): string =>
  n == null
    ? "—"
    : `${n.toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const qty = (n: number | null): string => (n == null ? "—" : n.toLocaleString("bg-BG"));

const when = (iso: string): string =>
  new Date(iso).toLocaleString("bg-BG", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });

/** Folded text for the in-table search (case and spacing insensitive). */
const fold = (s: string) => s.toLocaleLowerCase("bg-BG").replace(/\s+/g, " ").trim();

/**
 * „За редакция“: drop a Microinvest export, compare it against the live shop,
 * and list every product whose stock or price differs. The last result is
 * remembered on the server, so a reload shows it again. Read-only: nothing here
 * changes the shop.
 */
/* Kept for the Microinvest-file upload (POST /api/catalog/reconcile). The
 * screen itself now lives in „За одобрение → За редакция“
 * (za-redakcia-panel.tsx), which reuses ReportRow and StatTile from here. */
export function ReconcilePanel({ initial }: { initial: StoredStockDiff | null }) {
  const [state, setState] = React.useState<State>(
    initial ? { phase: "done", data: initial } : { phase: "idle" },
  );
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inFlight = React.useRef(false);

  const current = state.phase === "done" ? state.data : state.phase === "error" ? state.previous : null;

  const handleFile = React.useCallback(
    async (file: File) => {
      if (inFlight.current) return;
      if (!file.name.match(/\.(xls|xlsx)$/i)) {
        setState({ phase: "error", message: "Моля, качи .xls или .xlsx файл.", previous: current });
        return;
      }
      inFlight.current = true;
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
        setState({
          phase: "error",
          message: (e as Error).message || "Непозната грешка",
          previous: current,
        });
      } finally {
        inFlight.current = false;
        if (inputRef.current) inputRef.current.value = "";
      }
    },
    [current],
  );

  const pick = () => inputRef.current?.click();

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".xls,.xlsx"
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) handleFile(f);
      }}
    />
  );

  const readOnlyNote = (
    <p className="flex items-start gap-2 text-xs text-cream-muted">
      <Icons.shield className="mt-0.5 size-3.5 shrink-0 text-brass" aria-hidden />
      Само за преглед: оттук нищо не се променя в магазина. Количества и цени се оправят ръчно в CloudCart.
    </p>
  );

  if (state.phase === "loading") {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="flex items-center gap-2 text-sm text-cream-muted">
          <Icons.loader className="size-4 animate-spin text-brass" />
          Сверяване с магазина… (четем всички цени и наличности от CloudCart, около 30 секунди)
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  }

  if (current) {
    return (
      <div className="space-y-5">
        {readOnlyNote}
        {state.phase === "error" ? (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
            Новият файл не мина: {state.message} Показваме предишната проверка.
          </p>
        ) : null}
        <ReportView key={current.checkedAt} data={current} onNewFile={pick} />
        {fileInput}
      </div>
    );
  }

  // idle / error with nothing remembered → the dropzone
  return (
    <div className="space-y-3">
      {readOnlyNote}
      <div
        role="button"
        tabIndex={0}
        onClick={pick}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && pick()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
        onDragOver={(e) => e.preventDefault()}
        className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line bg-ink-2/40 px-6 py-10 text-center transition-colors hover:border-brass/60 hover:bg-ink-2/70 focus-visible:border-brass focus-visible:outline-none"
      >
        <Icons.upload className="size-7 text-cream-faint" />
        <p className="text-sm text-cream-muted">
          Плъзни файла „Стоки“ от Microinvest тук или{" "}
          <span className="text-brass underline underline-offset-2">избери от устройството</span>
        </p>
        <p className="text-[11px] text-cream-faint">
          Свързваме по код и показваме къде количеството или цената в сайта се различава от склада.
        </p>
      </div>
      {fileInput}
      {state.phase === "error" ? (
        <p role="alert" className="text-xs text-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/* --- the report ---------------------------------------------------------- */

const FILTERS: { key: ReconcileFilter; label: string }[] = [
  { key: "stock", label: "Само разлики в количество" },
  { key: "price", label: "Само разлики в цена" },
  { key: "all", label: "Всички" },
  { key: "missing", label: "Не са в магазина" },
];

function ReportView({ data, onNewFile }: { data: Resp; onNewFile: () => void }) {
  const { report, fileName, hasQuantity, shopOrigin } = data;
  const s = report.summary;
  const [filter, setFilter] = React.useState<ReconcileFilter>(hasQuantity ? "stock" : "price");
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);

  const counts: Record<ReconcileFilter, number> = React.useMemo(
    () => ({
      stock: s.stockDiff,
      price: s.priceDrift,
      all: filterRows(report.rows, "all").length,
      missing: s.missing,
    }),
    [report.rows, s],
  );

  const rows = React.useMemo(() => {
    const base = filterRows(report.rows, filter);
    const q = fold(query);
    if (!q) return base;
    return base.filter((r) => fold(`${r.name} ${r.kod ?? ""} ${r.category ?? ""}`).includes(q));
  }, [report.rows, filter, query]);

  React.useEffect(() => setLimit(PAGE), [filter, query]);

  const download = () => {
    // BOM so Excel opens Cyrillic correctly; ; delimiter for the BG locale.
    const blob = new Blob(["﻿" + rowsToCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `za-redakcia-${filter}-${data.checkedAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* source + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm text-cream">
            <Icons.sheet className="mr-1.5 inline size-4 text-brass" aria-hidden />
            {fileName}
          </p>
          <p className="text-[11px] text-cream-faint tabular-nums">
            Проверено {when(data.checkedAt)}
            {data.checkedBy ? ` от ${data.checkedBy}` : ""} · {s.total.toLocaleString("bg-BG")} реда във
            файла · {s.matched.toLocaleString("bg-BG")} намерени в магазина
          </p>
          {data.saved === false ? (
            <p className="text-[11px] text-warning">
              Резултатът не се запомни на сървъра: след презареждане ще трябва да качиш файла отново.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={download} disabled={rows.length === 0}>
            <Icons.download /> Изнеси CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={onNewFile}>
            <Icons.upload /> Нов файл
          </Button>
        </div>
      </div>

      {/* summary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile tone="danger" icon={<Icons.alert className="size-4" />} value={s.stockout} label="Изчерпани в сайта, а има в склада" />
        <StatTile tone="warning" icon={<Icons.package className="size-4" />} value={s.oversell} label="Има ги в сайта, няма ги в склада" />
        <StatTile tone="neutral" icon={<Icons.boxes className="size-4" />} value={s.under + s.over} label="Друга разлика в количеството" />
        <StatTile tone="warning" icon={<Icons.tag className="size-4" />} value={s.priceDrift} label="Различна цена" />
      </div>

      {!hasQuantity ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
          <Icons.info className="mt-0.5 size-3.5 shrink-0" />
          Файлът няма колона „Количество“, затова наличността не е сверена. Показани са само разликите в цената.
        </p>
      ) : s.siteOnly > 0 ? (
        <p className="flex items-start gap-2 text-[11px] text-cream-faint">
          <Icons.info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {s.siteOnly.toLocaleString("bg-BG")} продукта имат наличност в сайта, но ги няма във файла. Броим ги като 0 в
          склада, защото справката от Microinvest съдържа само наличните стоки.
        </p>
      ) : null}

      {/* toolbar: filters (left) + search (right) */}
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label="Филтър"
          className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line bg-surface p-[3px]"
        >
          {FILTERS.filter((f) => hasQuantity || f.key !== "stock").map((f) => {
            const on = f.key === filter;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium",
                  "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
                  on ? "bg-cream font-semibold text-white" : "text-cream-muted hover:text-cream",
                )}
              >
                <span>{f.label}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-px font-mono text-[11px] font-semibold tabular-nums",
                    on ? "bg-white/16 text-white" : "bg-surface-3 text-cream-faint",
                  )}
                >
                  {counts[f.key].toLocaleString("bg-BG")}
                </span>
              </button>
            );
          })}
        </div>
        <div className="grow" />
        <div className="relative w-full sm:w-auto sm:min-w-[230px]">
          <Icons.search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Търси по име, код или група"
            placeholder="Търси по име или код…"
            className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
          />
        </div>
      </div>

      {/* table */}
      <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-sm card-varnish">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Icons.check className="size-6 text-success" />
            <p className="text-sm text-cream-muted">
              {query ? "Нищо не съвпада с търсенето." : "Няма разлики в тази група."}
            </p>
          </div>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>Продукт</Th>
                <Th className="hidden md:table-cell">Код</Th>
                <Th className="hidden text-right md:table-cell">Склад</Th>
                <Th className="hidden text-right md:table-cell">Сайт</Th>
                <Th className="hidden text-right md:table-cell">Разлика</Th>
                <Th className="hidden text-right md:table-cell">Цена сайт</Th>
                <Th className="hidden text-right md:table-cell">Цена файл</Th>
                <Th className="text-right">
                  <span className="sr-only">Връзки</span>
                </Th>
              </tr>
            </THead>
            <TBody>
              {rows.slice(0, limit).map((r, i) => (
                <ReportRow key={`${r.kod ?? "?"}-${r.productId ?? "x"}-${i}`} row={r} shopOrigin={shopOrigin} />
              ))}
            </TBody>
          </Table>
        )}
        {rows.length > limit ? (
          <div className="flex items-center justify-between gap-3 border-t border-line/70 px-4 py-2.5 text-[12px] text-cream-faint">
            <span className="tabular-nums">
              Показани {limit.toLocaleString("bg-BG")} от {rows.length.toLocaleString("bg-BG")}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
              Покажи още
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ReportRow({ row, shopOrigin }: { row: ReconcileRow; shopOrigin: string | null }) {
  const priced = row.issues.includes("price");
  const missing = row.issues.includes("missing");
  const risk = row.stockRisk;
  const d = row.qtyDelta;
  const riskTone =
    risk === "stockout" || risk === "oversell" ? "text-danger" : risk ? "text-warning" : "text-cream-faint";

  return (
    <Tr>
      <Td className="max-w-[240px] sm:max-w-[320px]">
        <span className="block truncate text-cream" title={row.name}>
          {row.name}
        </span>
        <span className="block truncate text-[11px] text-cream-faint">
          <span className="font-mono md:hidden">{row.kod ?? "—"} · </span>
          {row.category ?? ""}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1">
          {risk ? (
            <Badge tone={risk === "stockout" || risk === "oversell" ? "danger" : "warning"}>
              {STOCK_RISK_LABEL[risk]}
            </Badge>
          ) : null}
          {priced ? <Badge tone="warning">Различна цена</Badge> : null}
          {row.issues.includes("siteOnly") ? <Badge tone="neutral">Няма го във файла</Badge> : null}
          {missing ? <Badge tone="neutral">Не е в магазина</Badge> : null}
          {row.issues.includes("dupe") ? <Badge tone="info">Дублиран код</Badge> : null}
          {row.issues.includes("byName") ? <Badge tone="neutral">Свързан по име</Badge> : null}
        </span>
        {/* phone: the numeric columns are hidden, so the numbers ride along here */}
        <span className="mt-1 block text-[12px] tabular-nums text-cream-muted md:hidden">
          Склад {qty(row.sheetQty)} · сайт {missing ? "—" : qty(row.liveQty ?? 0)}
          {d != null && d !== 0 ? (
            <span className={cn("font-semibold", riskTone)}> ({d > 0 ? "+" : ""}{d.toLocaleString("bg-BG")})</span>
          ) : null}
        </span>
        {priced ? (
          <span className="block text-[12px] tabular-nums text-cream-muted md:hidden">
            Цена: сайт {eur(row.livePrice)} · файл {eur(row.sheetPrice)}
          </span>
        ) : null}
      </Td>
      <Td className="hidden font-mono text-xs text-cream-faint tabular-nums md:table-cell">{row.kod ?? "—"}</Td>
      <Td className="hidden text-right tabular-nums text-cream-muted md:table-cell">{qty(row.sheetQty)}</Td>
      <Td
        className={cn(
          "hidden text-right tabular-nums md:table-cell",
          risk ? "font-semibold text-cream" : "text-cream-muted",
        )}
      >
        {missing ? "—" : qty(row.liveQty ?? 0)}
      </Td>
      <Td className={cn("hidden text-right font-semibold tabular-nums whitespace-nowrap md:table-cell", riskTone)}>
        {d == null || d === 0 ? "—" : `${d > 0 ? "+" : ""}${d.toLocaleString("bg-BG")}`}
      </Td>
      <Td className="hidden text-right tabular-nums whitespace-nowrap md:table-cell">
        <span className={priced ? "font-medium text-cream" : "text-cream-muted"}>{eur(row.livePrice)}</span>
      </Td>
      <Td className="hidden text-right tabular-nums whitespace-nowrap md:table-cell">
        <span className="text-cream-muted">{eur(row.sheetPrice)}</span>
        {priced && row.priceDelta != null ? (
          <span className="block text-[11px] text-warning">
            {row.priceDelta > 0 ? "сайтът е по-скъп с " : "сайтът е по-евтин с "}
            {eur(Math.abs(row.priceDelta))}
          </span>
        ) : null}
      </Td>
      <Td className="text-right">
        {row.productId != null ? (
          <span className="inline-flex items-center gap-1">
            {shopOrigin ? (
              <a
                href={cloudcartAdminProductUrl(shopOrigin, row.productId)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Отвори ${row.name} в CloudCart`}
                title="Отвори в CloudCart"
                className="inline-flex size-11 items-center justify-center rounded-[8px] text-cream-muted transition-colors hover:bg-surface-2 hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass md:size-9"
              >
                <Icons.external className="size-4" />
              </a>
            ) : null}
            <Link
              href={dashboardProductHref(row.productId)}
              aria-label={`Отвори ${row.name} в таблото`}
              title="Отвори в таблото"
              className="inline-flex size-11 items-center justify-center rounded-[8px] text-cream-muted transition-colors hover:bg-surface-2 hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass md:size-9"
            >
              <Icons.arrowUpRight className="size-4" />
            </Link>
          </span>
        ) : null}
      </Td>
    </Tr>
  );
}

export function StatTile({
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
