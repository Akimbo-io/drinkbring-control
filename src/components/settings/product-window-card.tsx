"use client";

/**
 * Настройки → Ботове. How far back the automations look (app_settings
 * .product_window, src/lib/product-window.ts). Owner picks 12 / 24 / 36 months;
 * everyone else sees the current value read-only. Changes nothing in the shop.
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
import { Icons } from "@/components/ui/icons";
import { productWindowNote } from "@/lib/product-window";

const CHOICES: Array<{ months: number; label: string }> = [
  { months: 12, label: "1 година" },
  { months: 24, label: "2 години" },
  { months: 36, label: "3 години" },
];

export function ProductWindowCard({
  initialMonths,
  canManage,
}: {
  initialMonths: number;
  canManage: boolean;
}) {
  const router = useRouter();
  const [months, setMonths] = React.useState(initialMonths);
  const [busy, setBusy] = React.useState(false);

  async function choose(next: number) {
    if (busy || next === months) return;
    setBusy(true);
    try {
      const res = await fetch("/api/settings/product-window", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ months: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Промяната не успя", { description: data.error ?? "Опитай отново." });
        return;
      }
      setMonths(Number(data.months));
      toast.success(`Ботовете гледат последните ${data.months} месеца`, {
        description: "Важи от следващото им пускане. Продуктите с наличност се обработват винаги.",
      });
      router.refresh();
    } catch (err) {
      toast.error("Промяната не успя", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="bots" aria-labelledby="bots-h" className="scroll-mt-20">
      <CardHeader>
        <div>
          <CardTitle id="bots-h">Ботове: кои продукти обработват</CardTitle>
          <CardDescription>
            Сравнението с конкуренти, предложенията за цени, AI описанията и
            изборът на продукти за блога и социалните мрежи пропускат стари
            продукти без наличност. Синхронизацията с магазина остава пълна.
          </CardDescription>
        </div>
        <Icons.clock className="size-5 text-brass" />
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-cream-muted">{productWindowNote(months)}</p>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Период">
            {CHOICES.map((c) => (
              <Button
                key={c.months}
                size="sm"
                variant={c.months === months ? "primary" : "outline"}
                aria-pressed={c.months === months}
                disabled={busy}
                onClick={() => choose(c.months)}
              >
                {c.label}
              </Button>
            ))}
            {busy ? <Icons.loader className="size-4 animate-spin text-cream-faint" /> : null}
          </div>
        ) : (
          <p className="text-[11px] text-cream-faint">Само собственик може да сменя периода.</p>
        )}
      </CardContent>
    </Card>
  );
}
