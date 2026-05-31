"use client";

import * as React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Icons } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/empty";
import { PushModal } from "@/components/catalog/push-modal";

export type PushPanelProduct = {
  cloudcart_id: number;
  name: string;
  ai_enriched_at: string | null;
  cloudcart_pushed_at: string | null;
};

export function PushPanel({
  products,
  liveEnabled,
}: {
  products: PushPanelProduct[];
  liveEnabled: boolean;
}) {
  const [active, setActive] = React.useState<PushPanelProduct | null>(null);

  return (
    <>
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              Готови за качване
              <Badge tone={liveEnabled ? "success" : "warning"}>
                {liveEnabled ? "LIVE" : "симулация"}
              </Badge>
            </CardTitle>
            <CardDescription>
              Преглеждай ред по ред. AI описанието отива в drinkbring.com само
              след натискане на „Одобри и качи“ — никога автоматично.
            </CardDescription>
          </div>
          <Icons.send className="text-brass size-5" />
        </CardHeader>
        <CardContent className="pt-0">
          {products.length === 0 ? (
            <EmptyState
              icon={Icons.check}
              title="Няма чакащи продукти"
              description="Когато AI напише ново описание, продуктът ще се появи тук за преглед."
            />
          ) : (
            <div className="divide-y divide-line/60">
              {products.map((p) => (
                <div
                  key={p.cloudcart_id}
                  className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="text-sm text-cream truncate">{p.name}</div>
                    <div className="text-[11px] text-cream-faint mono-num">
                      CloudCart #{p.cloudcart_id}
                      {p.cloudcart_pushed_at
                        ? " · качено по-рано, AI е пренаписан"
                        : " · ново"}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setActive(p)}>
                    <Icons.eye /> Прегледай
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {active ? (
        <PushModal
          cloudcartId={active.cloudcart_id}
          name={active.name}
          liveEnabled={liveEnabled}
          onClose={() => setActive(null)}
        />
      ) : null}
    </>
  );
}
