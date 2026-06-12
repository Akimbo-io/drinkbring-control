"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

/**
 * Re-runs the page's server load (router.refresh) — for screens whose data
 * is fetched live on render (integration pings, price rows).
 */
export function RefreshButton({ label = "Обнови" }: { label?: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {pending ? <Icons.loader className="animate-spin" /> : <Icons.refresh />}
      {label}
    </Button>
  );
}
