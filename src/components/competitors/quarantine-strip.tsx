"use client";

/**
 * "За проверка" — the amber quarantine strip (.quar in the mockup). Lists
 * product–shop pairs whose price ratio is implausible (likely a wrong volume,
 * a stale offer, or a data-extraction slip) so they never drive an automatic
 * correction.
 *
 * Per-row actions:
 *  - "Грешно съвпадение" → POST /api/competitors/dismiss with kind=wrong_match
 *    (REAL, db/034): the listing isn't this product — scrub it from the whole
 *    comparison AND stop the matcher re-linking it. The strongest action; these
 *    quarantine rows are the prime wrong-match suspects.
 *  - "Пренебрегни" → POST /api/competitors/dismiss (REAL, db/030): hides the
 *    pair from the suggestion engine only; the price stays in the display.
 *    Optimistic removal; 503 before the migration is shown as a calm notice.
 *  - "Потвърди" → LOCAL session acknowledge ONLY. There is NO backing endpoint
 *    that records "this price is correct" (getPriceOutliers is read-only), so
 *    this just collapses the row for the current session and does not persist.
 *    Labeled honestly; do not imply it survives a refresh.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Icons } from "@/components/ui/icons";
import { eur } from "@/lib/format";
import { ProductThumb } from "@/components/ui/product-thumb";
import type { PriceOutlier } from "@/lib/competitors";

const key = (o: PriceOutlier) => `${o.productId}:${o.shopId}`;

export function QuarantineStrip({ rows }: { rows: PriceOutlier[] }) {
  const router = useRouter();
  // Locally hidden this session: either acknowledged ("Потвърди", not persisted)
  // or dismissed ("Пренебрегни", persisted server-side). Kept distinct only so
  // the busy/undo spinner targets the right row.
  const [hidden, setHidden] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Collapsed hides the list; the header stays visible so the count is always
  // readable. Defaults collapsed — the strip can run long and these rows never
  // drive automatic corrections, so it folds away until you choose to review.
  const [collapsed, setCollapsed] = React.useState(true);

  const visible = rows.filter((o) => !hidden.has(key(o)));
  if (rows.length === 0) return null;

  const acknowledge = (o: PriceOutlier) => {
    // Local-only: no endpoint records "confirmed correct"; collapse for now.
    setHidden((prev) => new Set(prev).add(key(o)));
  };

  // Persist a hide for this pair. kind="skip" mutes only the suggestion (db/030);
  // kind="wrong_match" scrubs it everywhere and stops re-linking (db/034).
  const hide = async (
    o: PriceOutlier,
    { kind, reason }: { kind: "skip" | "wrong_match"; reason: string },
  ) => {
    const k = key(o);
    if (busy) return;
    setBusy(k);
    setError(null);
    try {
      const res = await fetch("/api/competitors/dismiss", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product_id: o.productId,
          shop_id: o.shopId,
          reason,
          kind,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 503) {
        setError("Функцията очаква активиране от техническия екип.");
        return;
      }
      if (!res.ok) throw new Error(data.error ?? "Действието не успя. Опитай отново.");
      setHidden((prev) => new Set(prev).add(k));
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const ignore = (o: PriceOutlier) =>
    hide(o, { kind: "skip", reason: "Пренебрегнат от прегледа за проверка" });

  const markWrongMatch = (o: PriceOutlier) =>
    hide(o, { kind: "wrong_match", reason: "Грешно съвпадение" });

  return (
    <section
      aria-labelledby="quar-title"
      className="overflow-hidden rounded-xl border border-warning/40 bg-warning/[0.06]"
    >
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        aria-controls="quar-body"
        className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-warning/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-warning/60 sm:px-5 ${
          collapsed ? "" : "border-b border-warning/30"
        }`}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-warning/15 text-warning">
          <Icons.flag className="size-4" aria-hidden />
        </span>
        <div>
          <h2 id="quar-title" className="display text-[15px] font-semibold text-cream">
            За проверка · {rows.length.toLocaleString("bg-BG")}{" "}
            {rows.length === 1 ? "цена за проверка" : "цени за проверка"}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-cream-muted">
            Вероятни грешки в данните · не се прилагат автоматично, докато не ги
            провериш ти.
          </p>
        </div>
        <Icons.chevronDown
          className={`ms-auto size-4 shrink-0 text-cream-muted transition-transform ${
            collapsed ? "-rotate-90" : ""
          }`}
          aria-hidden
        />
      </button>

      <div id="quar-body" hidden={collapsed}>
      <ul role="list">
        {visible.map((o) => {
          const k = key(o);
          return (
            <li
              key={k}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-warning/20 px-4 py-3 first:border-t-0 sm:px-5"
            >
              <div className="flex min-w-[200px] items-center gap-3">
                <ProductThumb name={o.productName} image={o.productImage} />
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-cream">
                    {o.productUrl ? (
                      <a
                        href={o.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Отвори ${o.productName} в drinkbring.com`}
                        className="underline-offset-2 hover:text-brass hover:underline"
                      >
                        {o.productName}
                      </a>
                    ) : (
                      o.productName
                    )}
                  </div>
                  {o.productSku ? (
                    <div className="font-mono text-[11px] text-cream-faint">
                      {o.productSku}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="font-mono text-[13.5px] font-semibold tabular-nums text-oxblood-strong">
                {o.compUrl ? (
                  <a
                    href={o.compUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Отвори офертата в ${o.shopName}`}
                    className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
                  >
                    {eur(o.compPrice)}
                    <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                  </a>
                ) : (
                  eur(o.compPrice)
                )}
              </div>

              <p className="min-w-[220px] flex-1 text-[12.5px] leading-relaxed text-cream-muted">
                {o.hint} <span className="text-cream-faint">· {o.shopName}</span>
              </p>

              <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
                {/* Local acknowledge only — see component header. */}
                <button
                  type="button"
                  onClick={() => acknowledge(o)}
                  disabled={busy != null}
                  title="Скрий за тази сесия (не се запазва)"
                  aria-label={`Потвърди ${o.productName} за тази сесия`}
                  className="inline-flex min-h-11 lg:min-h-[36px] items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-cream-muted transition-colors hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 disabled:opacity-50"
                >
                  <Icons.check className="size-3.5" aria-hidden /> Потвърди
                </button>
                <button
                  type="button"
                  onClick={() => markWrongMatch(o)}
                  disabled={busy != null}
                  title="Различен продукт — премахни от сравнението и не свързвай повече"
                  aria-label={`Маркирай ${o.productName} от ${o.shopName} като грешно съвпадение`}
                  className="inline-flex min-h-11 lg:min-h-[36px] items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-oxblood-strong transition-colors hover:bg-oxblood/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 disabled:opacity-50"
                >
                  {busy === k ? (
                    <Icons.loader className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Icons.flag className="size-3.5" aria-hidden />
                  )}
                  Грешно съвпадение
                </button>
                <button
                  type="button"
                  onClick={() => ignore(o)}
                  disabled={busy != null}
                  title="Скрий само от предложенията (цената остава в сравнението)"
                  aria-label={`Пренебрегни ${o.productName} от ${o.shopName}`}
                  className="inline-flex min-h-11 lg:min-h-[36px] items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-cream-muted transition-colors hover:bg-surface-2 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 disabled:opacity-50"
                >
                  {busy === k ? (
                    <Icons.loader className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Icons.x className="size-3.5" aria-hidden />
                  )}
                  Пренебрегни
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {error ? (
        <p role="alert" className="border-t border-warning/20 px-4 py-2.5 text-xs text-danger sm:px-5">
          {error}
        </p>
      ) : null}
      </div>
    </section>
  );
}
