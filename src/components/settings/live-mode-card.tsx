"use client";

/**
 * Настройки → Режим на таблото. The master test↔live switch.
 *
 * Owner-only control over app_settings.live_mode (db/042). Going LIVE un-gates
 * real writes to the shop (blog, social, AND product price pushes), so it asks
 * the owner to type a confirmation word first; going back to TEST is one click.
 * Workers see the current mode read-only.
 *
 * The switch itself writes nothing to the shop — it only decides whether the
 * next approved action (a publish, a price approval) is real or simulated.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Icons } from "@/components/ui/icons";
import { ModeBadge } from "@/components/ui/mode-badge";

const CONFIRM_WORD = "НА ЖИВО";

export function LiveModeCard({
  initialEnabled,
  canManage,
  autonomousBlogOn,
}: {
  initialEnabled: boolean;
  canManage: boolean;
  autonomousBlogOn: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState(initialEnabled);
  const [arming, setArming] = React.useState(false); // typed-confirm panel open
  const [confirmText, setConfirmText] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const matched = confirmText.trim().toUpperCase() === CONFIRM_WORD;

  async function flip(next: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/settings/live-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Превключването не успя", {
          description: data.error ?? "Опитай отново.",
        });
        return;
      }
      setEnabled(data.enabled === true);
      setArming(false);
      setConfirmText("");
      toast.success(
        data.enabled
          ? "Таблото е НА ЖИВО"
          : "Таблото е в тренировъчен режим",
        {
          description: data.enabled
            ? "Одобрените промени вече отиват в магазина drinkbring.com."
            : "Одобренията само се симулират — магазинът не се променя.",
        },
      );
      router.refresh();
    } catch (err) {
      toast.error("Превключването не успя", {
        description: (err as Error).message,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      // Anchor target for the Режим chip/pill in the sidebar and topbar —
      // landing on /settings#mode scrolls here and briefly outlines the card,
      // so "where do I actually switch?" answers itself.
      id="mode"
      varnish={false}
      aria-labelledby="mode-h"
      className="scroll-mt-20 border-brass/30 bg-gradient-to-b from-brass/[0.07] to-surface target:ring-2 target:ring-brass/60"
    >
      <CardHeader>
        <div className="flex items-start gap-3.5">
          <span
            className={
              enabled
                ? "rounded-lg border border-success/30 bg-success/10 p-2.5 text-success"
                : "rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-warning"
            }
          >
            <Icons.shield className="size-5" />
          </span>
          <div className="min-w-0">
            <CardTitle id="mode-h" className="flex items-center gap-2">
              Режим на таблото
              <ModeBadge live={enabled} />
            </CardTitle>
            <CardDescription>
              Решава дали одобренията променят истинския магазин, или само се
              упражняват. Това включва блога, социалните публикации и цените в
              drinkbring.com.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Current-state explainer */}
        {enabled ? (
          <div className="flex items-start gap-2 rounded-md border border-success/30 bg-success/5 p-3 text-xs text-cream-muted">
            <Icons.check className="mt-0.5 size-3.5 shrink-0 text-success" />
            <span>
              <span className="font-medium text-success">На живо.</span>{" "}
              Одобрените промени се прилагат веднага в магазина. Всяко одобрение
              на цена пак минава през отделно потвърждение преди да се запише.
            </span>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-cream-muted">
            <Icons.info className="mt-0.5 size-3.5 shrink-0 text-warning" />
            <span>
              <span className="font-medium text-warning">Тренировка.</span>{" "}
              Одобренията тук НЕ променят магазина — всичко се записва като проба.
              Така публикуването на статия отговаря „тренировъчен режим“.
            </span>
          </div>
        )}

        {!canManage ? (
          <p className="text-xs text-cream-faint">
            Само собственик може да сменя режима.
          </p>
        ) : enabled ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => flip(false)}
            >
              {busy ? (
                <Icons.loader className="animate-spin" />
              ) : (
                <Icons.shield />
              )}
              Върни в тренировка
            </Button>
            <span className="text-[11px] text-cream-faint">
              Спира всички реални промени към магазина веднага.
            </span>
          </div>
        ) : arming ? (
          <div className="space-y-3 rounded-md border border-danger/30 bg-danger/5 p-4">
            <div className="flex items-start gap-2 text-xs text-cream-muted">
              <Icons.info className="mt-0.5 size-3.5 shrink-0 text-danger" />
              <div className="space-y-1.5">
                <p className="font-medium text-cream">
                  Включване на режим НА ЖИВО
                </p>
                <p>Оттук нататък одобренията ще променят истинския магазин:</p>
                <ul className="ml-3.5 list-disc space-y-0.5">
                  <li>публикуване на статии в drinkbring.com</li>
                  <li>публикуване в социалните канали</li>
                  <li>
                    <span className="font-medium text-cream">
                      промени на цени и продукти в магазина
                    </span>
                  </li>
                </ul>
                {autonomousBlogOn ? (
                  <p className="text-warning">
                    Автономният режим за блога е включен — дневният цикъл ще
                    публикува статии сам, без клик.
                  </p>
                ) : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="live-confirm">
                Напиши <span className="font-mono text-cream">{CONFIRM_WORD}</span>,
                за да потвърдиш
              </Label>
              <Input
                id="live-confirm"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={CONFIRM_WORD}
                autoComplete="off"
                aria-describedby="live-confirm-hint"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="danger"
                size="sm"
                disabled={!matched || busy}
                onClick={() => flip(true)}
              >
                {busy ? <Icons.loader className="animate-spin" /> : <Icons.shield />}
                Включи на живо
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setArming(false);
                  setConfirmText("");
                }}
              >
                Откажи
              </Button>
              <span id="live-confirm-hint" className="text-[11px] text-cream-faint">
                Може да върнеш в тренировка по всяко време.
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" disabled={busy} onClick={() => setArming(true)}>
              <Icons.shield />
              Включи режим на живо
            </Button>
            <span className="text-[11px] text-cream-faint">
              Изисква потвърждение, защото променя истинския магазин.
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
