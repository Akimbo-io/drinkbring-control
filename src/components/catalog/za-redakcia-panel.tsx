"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import { Table, THead, TBody, Th } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { filterRows, rowsToCsv, type ReconcileFilter } from "@/lib/reconcile";
import {
  splitByWindow,
  summarize,
  type StoredZaRedakcia,
  type ZaRow,
} from "@/lib/za-redakcia";
import { ReportRow, StatTile } from "@/components/catalog/reconcile-panel";

type RefreshResp =
  | { kind: "ok"; data: StoredZaRedakcia; refreshed: boolean; saved: boolean }
  | { kind: "no-sheet"; data: StoredZaRedakcia | null }
  | { error: string };

const PAGE = 200;

const when = (iso: string, withYear = false): string =>
  new Date(iso).toLocaleString("bg-BG", {
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Sofia",
  });

const fold = (s: string) => s.toLocaleLowerCase("bg-BG").replace(/\s+/g, " ").trim();

type ZaFilter = Extract<ReconcileFilter, "stock" | "price" | "all">;

const FILTERS: { key: ZaFilter; label: string }[] = [
  { key: "stock", label: "Само количество" },
  { key: "price", label: "Само цена" },
  { key: "all", label: "Всички" },
];

/**
 * „За редакция“ tab of „За одобрение“: products from the latest uploaded goods
 * sheet that are already in the shop, where the site's quantity or price
 * differs from the sheet. Opening the tab re-checks the live shop when the last
 * check is older than a day (or a newer sheet was saved); „Обнови сега“ forces
 * it. Read-only: nothing here changes the shop.
 */
export function ZaRedakciaPanel({
  initial,
  autoRefresh,
  windowMonths,
}: {
  initial: StoredZaRedakcia | null;
  autoRefresh: boolean;
  windowMonths: number;
}) {
  const router = useRouter();
  const [data, setData] = React.useState<StoredZaRedakcia | null>(initial);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [noSheet, setNoSheet] = React.useState(false);
  const [notSaved, setNotSaved] = React.useState(false);
  const inFlight = React.useRef(false);

  const refresh = React.useCallback(
    async (force: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setRefreshing(true);
      setError(null);
      try {
        const res = await fetch("/api/catalog/za-redakcia", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ force }),
        });
        const body = (await res.json().catch(() => ({}))) as RefreshResp;
        if (!res.ok || "error" in body) {
          throw new Error(("error" in body && body.error) || `HTTP ${res.status}`);
        }
        if (body.kind === "no-sheet") {
          setNoSheet(true);
          if (body.data) setData(body.data);
        } else {
          setNoSheet(false);
          setData(body.data);
          setNotSaved(!body.saved);
          // Re-render the server part so the tab count matches the new list.
          if (body.refreshed) router.refresh();
        }
      } catch (e) {
        setError((e as Error).message || "Непозната грешка");
      } finally {
        inFlight.current = false;
        setRefreshing(false);
      }
    },
    [router],
  );

  // One automatic check per opening, only when the server said it's due.
  const autoRan = React.useRef(false);
  React.useEffect(() => {
    if (!autoRefresh || autoRan.current) return;
    autoRan.current = true;
    void refresh(false);
  }, [autoRefresh, refresh]);

  const readOnlyNote = (
    <p className="flex items-start gap-2 text-xs text-cream-muted">
      <Icons.shield className="mt-0.5 size-3.5 shrink-0 text-brass" aria-hidden />
      Само за преглед: оттук нищо не се променя в магазина. Количества и цени се оправят ръчно в CloudCart.
    </p>
  );

  if (!data) {
    if (refreshing) {
      return (
        <div className="space-y-4" aria-busy="true">
          {readOnlyNote}
          <p role="status" className="flex items-center gap-2 text-sm text-cream-muted">
            <Icons.loader className="size-4 animate-spin text-brass" />
            Сравняваме последния качен файл с магазина… (четем всички цени и наличности, около минута)
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-lg" />
        </div>
      );
    }
    return (
      <div className="space-y-4">
        {readOnlyNote}
        <div className="rounded-xl border border-line card-varnish px-6 py-14 text-center">
          <Icons.sheet className="mx-auto size-8 text-cream-faint" />
          <p className="mt-4 text-sm text-cream-muted">
            {noSheet || !error
              ? "Още няма качен файл със стоки, които вече са в магазина."
              : "Проверката не мина."}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-cream-faint">
            {noSheet || !error
              ? "Качи файла „Стоки“ от Каталог → „Качи файл“ и натисни „Запази за Фрина“. Списъкът се пълни сам от него."
              : error}
          </p>
          <Button className="mt-4" variant="secondary" size="sm" onClick={() => refresh(true)}>
            <Icons.refresh /> Провери отново
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {readOnlyNote}
      <ReportView
        key={data.checkedAt}
        data={data}
        windowMonths={windowMonths}
        refreshing={refreshing}
        onRefresh={() => refresh(true)}
      />
      {refreshing ? null : error ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
          Обновяването не мина: {error} Показваме предишната проверка.
        </p>
      ) : notSaved ? (
        <p className="text-[11px] text-warning">
          Резултатът не се запомни на сървъра: следващото отваряне ще провери магазина отново.
        </p>
      ) : null}
    </div>
  );
}

/* --- the list ------------------------------------------------------------- */

function ReportView({
  data,
  windowMonths,
  refreshing,
  onRefresh,
}: {
  data: StoredZaRedakcia;
  windowMonths: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { hasQuantity, shopOrigin, sheet } = data;
  const [filter, setFilter] = React.useState<ZaFilter>(hasQuantity ? "stock" : "price");
  const [showOlder, setShowOlder] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);

  const { recent, older } = React.useMemo(
    () => splitByWindow(data.rows, windowMonths),
    [data.rows, windowMonths],
  );
  const pool: ZaRow[] = showOlder ? data.rows : recent;
  const s = React.useMemo(() => summarize(pool), [pool]);

  const counts: Record<ZaFilter, number> = React.useMemo(
    () => ({
      stock: filterRows(pool, "stock").length,
      price: filterRows(pool, "price").length,
      all: filterRows(pool, "all").length,
    }),
    [pool],
  );

  const rows = React.useMemo(() => {
    const base = filterRows(pool, filter) as ZaRow[];
    const q = fold(query);
    if (!q) return base;
    return base.filter((r) => fold(`${r.name} ${r.kod ?? ""} ${r.category ?? ""}`).includes(q));
  }, [pool, filter, query]);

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
      {/* source + freshness + actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm text-cream" title={sheet.fileName ?? sheet.title}>
            <Icons.sheet className="mr-1.5 inline size-4 text-brass" aria-hidden />
            {sheet.fileName ?? sheet.title}
          </p>
          <p className="text-[12px] text-cream-muted tabular-nums">
            <Icons.upload className="mr-1.5 inline size-3.5 text-cream-faint" aria-hidden />
            Файлът е качен: {when(sheet.uploadedAt, true)}
          </p>
          <p className="text-[12px] text-cream-muted tabular-nums">
            <Icons.clock className="mr-1.5 inline size-3.5 text-cream-faint" aria-hidden />
            Проверено: {when(data.checkedAt)}
            {data.checkedBy ? <span className="text-cream-faint"> от {data.checkedBy}</span> : null}
          </p>
          <p className="text-[11px] text-cream-faint tabular-nums">
            {data.matched.toLocaleString("bg-BG")} от {sheet.rows.toLocaleString("bg-BG")} реда във файла са в
            магазина · {data.inSync.toLocaleString("bg-BG")} без разлика. Магазинът се проверява наново веднъж на
            ден, когато отвориш раздела.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={download} disabled={rows.length === 0}>
            <Icons.download /> Изнеси CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? <Icons.loader className="animate-spin" /> : <Icons.refresh />}
            {refreshing ? "Проверяваме…" : "Обнови сега"}
          </Button>
        </div>
      </div>

      {refreshing ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-brass/30 bg-brass/5 px-3 py-2 text-xs text-cream-muted"
        >
          <Icons.loader className="mt-0.5 size-3.5 shrink-0 animate-spin text-brass" aria-hidden />
          Проверяваме днешните количества и цени в магазина (около минута). Дотогава виждаш предишната проверка.
        </p>
      ) : null}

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
      ) : null}

      {/* toolbar: filters + older toggle (left), search (right) */}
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
                onClick={() => {
                  setFilter(f.key);
                  setLimit(PAGE);
                }}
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
        <button
          type="button"
          role="switch"
          aria-checked={showOlder}
          onClick={() => {
            setShowOlder((v) => !v);
            setLimit(PAGE);
          }}
          className={cn(
            "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass",
            showOlder
              ? "border-brass/50 bg-brass/10 font-semibold text-cream"
              : "border-line bg-surface text-cream-muted hover:border-cream-faint hover:bg-surface-2 hover:text-cream",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px]",
              showOlder ? "border-brass bg-brass text-white" : "border-line-strong bg-surface-2",
            )}
          >
            {showOlder ? <Icons.check className="size-3" /> : null}
          </span>
          Покажи и по-стари продукти
          <span className="tabular-nums text-[11px] font-normal text-cream-faint">{older.length}</span>
        </button>
        <div className="grow" />
        <div className="relative w-full sm:w-auto sm:min-w-[230px]">
          <Icons.search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cream-faint"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
            aria-label="Търси по име, код или група"
            placeholder="Търси по име или код…"
            className="h-11 w-full rounded-[9px] border border-line bg-surface-2 pl-9 pr-3 text-[13px] text-cream placeholder:text-cream-faint focus:border-brass focus:outline-none"
          />
        </div>
      </div>

      <p className="flex items-start gap-2 text-[11px] text-cream-faint">
        <Icons.info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {showOlder
          ? "Показани са всички продукти от файла, включително старите без наличност."
          : `Показваме продукти, променяни в последните ${windowMonths} месеца или с наличност в сайта или склада.${
              older.length > 0 ? ` ${older.length.toLocaleString("bg-BG")} по-стари без наличност са скрити.` : ""
            }`}
      </p>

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
