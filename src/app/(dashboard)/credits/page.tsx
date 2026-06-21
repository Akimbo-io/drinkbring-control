import { PageHeader } from "@/components/ui/sectiontitle";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { getCurrentProfile } from "@/lib/auth";
import { getCreditBalance, getCreditLedger } from "@/lib/credits";
import {
  creditsFor,
  creditsToEur,
  actionLabelBg,
  type MeteredAction,
} from "@/lib/credits/pricing";
import { TopUpForm } from "@/components/credits/topup-form";

export const dynamic = "force-dynamic";

const PRICE_ROWS: { action: MeteredAction; hint: string }[] = [
  { action: "blog.generate", hint: "текстът на една статия" },
  { action: "blog.image", hint: "корица + изображение в тялото" },
  { action: "video.generate", hint: "кратък клип (6 кадъра)" },
  { action: "social.image", hint: "1 изображение за пост" },
  { action: "social.caption", hint: "AI текст за пост" },
  { action: "news.digest", hint: "дневен бюлетин" },
  { action: "product.description", hint: "на продукт (групово при импорт)" },
  { action: "description.refine", hint: "подобряване на описание" },
];

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("bg-BG", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default async function CreditsPage() {
  const [profile, balance, ledger] = await Promise.all([
    getCurrentProfile(),
    getCreditBalance(),
    getCreditLedger(80),
  ]);
  const isOwner = profile?.role === "owner" && profile.active;
  const configured = balance != null;
  const low = configured && balance < creditsFor("blog.generate");

  return (
    <>
      <PageHeader
        eyebrow="Кредити"
        title="Кредити и разход"
        description="Всяко AI действие (статия, изображение, видео, описание) струва кредити според реалната цена на API-то, с тънък марж. Балансът е общ за целия екип. Зарежда се ръчно от собственика."
      />

      {/* ===================== BALANCE + TOP-UP ===================== */}
      <Card aria-labelledby="balance-h">
        <CardHeader className="border-b border-line">
          <div className="flex items-center gap-3.5">
            <span
              className={
                low
                  ? "rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-warning"
                  : "rounded-lg border border-brass/30 bg-brass/10 p-2.5 text-brass"
              }
            >
              <Icons.coins className="size-5" />
            </span>
            <div>
              <CardTitle id="balance-h" className="text-base">
                Наличен баланс
              </CardTitle>
              <CardDescription>Общ за целия екип</CardDescription>
            </div>
            <div className="ml-auto text-right">
              {configured ? (
                <>
                  <div className="display text-3xl font-medium tabular-nums text-cream">
                    {balance.toLocaleString("bg-BG")}
                    <span className="ml-1.5 text-base font-normal text-cream-faint">
                      кредита
                    </span>
                  </div>
                  <div className="text-xs text-cream-faint">
                    ≈ €{creditsToEur(balance).toFixed(2)}
                  </div>
                </>
              ) : (
                <Badge tone="neutral">не е активирано</Badge>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-5">
          {!configured ? (
            <div className="rounded-md border border-dashed border-line bg-surface/40 p-6 text-center">
              <Icons.coins className="mx-auto mb-2 size-6 text-cream-faint" />
              <div className="text-sm text-cream">
                Кредитната система още не е активирана
              </div>
              <p className="mx-auto mt-1 max-w-md text-xs text-cream-faint">
                След прилагане на миграция db/036 тук се появяват балансът,
                зареждането и историята на разхода.
              </p>
            </div>
          ) : (
            <>
              {low ? (
                <div className="mb-4 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-warning">
                  <Icons.info className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Балансът е нисък. Някои действия може да се блокират, докато не
                    заредиш кредити.
                  </span>
                </div>
              ) : null}
              {isOwner ? (
                <div>
                  <div className="mb-3 text-[11px] uppercase tracking-[0.16em] text-cream-faint">
                    Зареди кредити
                  </div>
                  <TopUpForm />
                </div>
              ) : (
                <p className="text-xs text-cream-faint">
                  Само собственик може да зарежда кредити. Свържи се с него, ако
                  балансът е нисък.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* ===================== PRICE LIST ===================== */}
      <Card aria-labelledby="prices-h">
        <CardHeader>
          <div>
            <CardTitle id="prices-h">Колко струва кое действие</CardTitle>
            <CardDescription>
              Цените са по реалния разход на API-то плюс 15% марж. Закръгля се
              нагоре до цял кредит.
            </CardDescription>
          </div>
          <Icons.tag className="size-5 text-brass" />
        </CardHeader>
        <CardContent className="p-0">
          <ul className="divide-y divide-line">
            {PRICE_ROWS.map(({ action, hint }) => {
              const credits = creditsFor(action);
              return (
                <li
                  key={action}
                  className="flex items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm text-cream">{actionLabelBg(action)}</div>
                    <div className="text-[11px] text-cream-faint">{hint}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-medium tabular-nums text-brass">
                      {credits.toLocaleString("bg-BG")} кр.
                    </div>
                    <div className="text-[11px] text-cream-faint">
                      ≈ €{creditsToEur(credits).toFixed(2)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* ===================== LEDGER ===================== */}
      <Card aria-labelledby="ledger-h">
        <CardHeader>
          <div>
            <CardTitle id="ledger-h">История на разхода</CardTitle>
            <CardDescription>
              Последните действия и зареждания, най-новото отгоре.
            </CardDescription>
          </div>
          <Icons.clock className="size-5 text-brass" />
        </CardHeader>
        <CardContent className="p-0">
          {ledger.length === 0 ? (
            <p className="px-5 py-6 text-center text-xs text-cream-faint">
              Все още няма движения по баланса.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-cream-faint">
                    <th className="px-5 py-2.5 font-medium">Дата</th>
                    <th className="px-3 py-2.5 font-medium">Действие</th>
                    <th className="px-3 py-2.5 font-medium">Кой</th>
                    <th className="px-3 py-2.5 text-right font-medium">Кредити</th>
                    <th className="px-5 py-2.5 text-right font-medium">Баланс</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {ledger.map((e) => {
                    const isTopup = e.kind === "topup";
                    return (
                      <tr key={e.id} className="text-cream-muted">
                        <td className="whitespace-nowrap px-5 py-2.5 text-[11px] tabular-nums text-cream-faint">
                          {fmtDate(e.at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="text-cream">
                            {e.note && isTopup ? e.note : actionLabelBg(e.action)}
                          </span>
                          {e.entityLabel && !isTopup ? (
                            <span className="ml-1.5 text-[11px] text-cream-faint">
                              {e.entityLabel}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-cream-faint">
                          {e.actorName}
                        </td>
                        <td
                          className={
                            "whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums " +
                            (isTopup ? "text-success" : "text-cream")
                          }
                        >
                          {isTopup ? "+" : "−"}
                          {e.credits.toLocaleString("bg-BG")}
                        </td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums text-cream-faint">
                          {e.balanceAfter.toLocaleString("bg-BG")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
