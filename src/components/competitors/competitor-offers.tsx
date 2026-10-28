/**
 * "Цени при всички магазини": every competitor's latest price for ONE product,
 * shown under its row in the price monitor (expanded by default while a product
 * search is active). Our price leads for reference, then Меди Трейд (reference
 * only), then the shops cheapest first; sold-out offers sit last, dimmed.
 * Each price carries the date it was last checked by the daily sync.
 *
 * Pure view: data comes from CompetitorPriceRow.offers (server-built).
 */
import { cn } from "@/lib/cn";
import { eur } from "@/lib/format";
import { Icons } from "@/components/ui/icons";
import type { CompetitorOffer } from "@/lib/competitors";

/** "27 октомври" from a YYYY-MM-DD scrape date (year only when it differs). */
export function formatOfferDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("bg-BG", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function CompetitorOffers({
  productName,
  ourPrice,
  offers,
  anchorDate,
  id,
}: {
  productName: string;
  ourPrice: number | null;
  offers: CompetitorOffer[];
  /** Newest scrape date in the whole set: older offer dates are flagged. */
  anchorDate: string | null;
  /** DOM id, referenced by the row's toggle (aria-controls). */
  id: string;
}) {
  return (
    <div
      id={id}
      // Phone: the table scrolls sideways, so pin the panel to the visible
      // width (viewport minus page, card and cell padding) instead of letting
      // it stretch to the full table width off-screen.
      className="sticky left-3 w-[calc(100vw-3.75rem)] rounded-lg border border-line/70 bg-surface-2/40 p-3 sm:p-4 md:static md:w-auto"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[12.5px] font-semibold text-cream">
          Цени при всички магазини
          <span className="ml-1.5 font-normal text-cream-faint">
            · {offers.length.toLocaleString("bg-BG")}{" "}
            {offers.length === 1 ? "оферта" : "оферти"}
          </span>
        </p>
        <p className="text-[11.5px] text-cream-faint">
          Цените се проверяват автоматично всяка сутрин.
        </p>
      </div>

      {offers.length === 0 ? (
        <p className="text-[12.5px] text-cream-faint">
          Още няма цени от конкуренти за този продукт.
        </p>
      ) : (
        <ul
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3"
          aria-label={`Цени за ${productName} при всички магазини`}
        >
          <li className="flex items-center justify-between gap-3 rounded-md border border-brass/40 bg-brass/[0.06] px-3 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-cream">
                Нашата цена
              </div>
              <div className="text-[11.5px] text-cream-faint">drinkbring.com</div>
            </div>
            <div className="shrink-0 text-right text-[14px] font-semibold tabular-nums text-cream">
              {ourPrice != null ? eur(ourPrice) : "—"}
            </div>
          </li>

          {offers.map((o) => {
            const diff = ourPrice != null ? o.price - ourPrice : null;
            const cheaper = diff != null && diff < -0.005;
            const dearer = diff != null && diff > 0.005;
            const old = anchorDate != null && o.scrapeDate < anchorDate;
            // Reference (Меди Трейд) and sold-out offers are not part of the
            // comparison, so their gap stays neutral instead of red/green.
            const counts = o.inStock && !o.reference;
            return (
              <li
                key={o.shopId}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-md border border-line/70 bg-surface px-3 py-2.5",
                  !o.inStock && "opacity-60",
                )}
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {o.url ? (
                      <a
                        href={o.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Отвори офертата в ${o.shopName}`}
                        className="inline-flex min-w-0 items-center gap-1 text-[13px] font-medium text-cream underline-offset-2 hover:text-brass hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass/60 rounded-sm"
                      >
                        <span className="truncate">{o.shopName}</span>
                        <Icons.external className="size-3 shrink-0 opacity-60" aria-hidden />
                      </a>
                    ) : (
                      <span className="truncate text-[13px] font-medium text-cream">
                        {o.shopName}
                      </span>
                    )}
                    {o.reference ? (
                      <span
                        className="shrink-0 rounded bg-brass/15 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-brass"
                        title="Цена от месечната оферта на Меди Трейд. Само за справка, не влиза в сравнението."
                      >
                        справка
                      </span>
                    ) : null}
                    {!o.inStock ? (
                      <span className="shrink-0 rounded bg-surface-3 px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-cream-muted">
                        изчерпан
                      </span>
                    ) : null}
                  </div>
                  <div
                    className={cn(
                      "inline-flex items-center gap-1 text-[11.5px]",
                      old ? "text-warning" : "text-cream-faint",
                    )}
                    title={
                      old
                        ? "Магазинът не е проверен успешно при последното обхождане, това е последната известна цена."
                        : undefined
                    }
                  >
                    <Icons.clock className="size-3 shrink-0" aria-hidden />
                    проверено {formatOfferDate(o.scrapeDate)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[14px] font-semibold tabular-nums text-cream">
                    {eur(o.price)}
                  </div>
                  {diff != null ? (
                    <div
                      className={cn(
                        "text-[11.5px] font-medium tabular-nums",
                        counts && cheaper
                          ? "text-oxblood-strong"
                          : counts && dearer
                            ? "text-success"
                            : "text-cream-faint",
                      )}
                      title={
                        cheaper
                          ? "По-евтино от нас"
                          : dearer
                            ? "По-скъпо от нас"
                            : "Същата цена"
                      }
                    >
                      {cheaper || dearer
                        ? `${diff > 0 ? "+" : "−"}${eur(Math.abs(diff))}`
                        : "наравно"}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
