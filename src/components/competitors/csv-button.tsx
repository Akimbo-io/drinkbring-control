"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

export type CsvRow = {
  productName: string;
  productSku: string | null;
  ourPrice: number | null;
  mediTrediPrice: number | null;
  lowestPrice: number | null;
  lowestShopName: string | null;
  marketAvg: number | null;
  marketMax: number | null;
  ourRank: number;
  totalShops: number;
  matchConfidence: number | null;
  priorityRank: number | null;
};

const HEADERS = [
  "Продукт",
  "SKU",
  "Наша цена (EUR)",
  "Меди Трейд (EUR)",
  "Най-ниска конкурентна (EUR)",
  "Магазин",
  "Пазар средно (EUR)",
  "Пазар макс (EUR)",
  "Нашата позиция",
  "Магазини общо",
  "Сигурност на съвпадението",
  "Приоритет",
];

function csvEscape(v: string): string {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Client-side CSV of the comparison table — no extra round trip. */
export function DownloadCsvButton({ rows }: { rows: CsvRow[] }) {
  const download = () => {
    const lines = [HEADERS.join(";")];
    for (const r of rows) {
      lines.push(
        [
          r.productName,
          r.productSku ?? "",
          r.ourPrice?.toFixed(2) ?? "",
          r.mediTrediPrice?.toFixed(2) ?? "",
          r.lowestPrice?.toFixed(2) ?? "",
          r.lowestShopName ?? "",
          r.marketAvg?.toFixed(2) ?? "",
          r.marketMax?.toFixed(2) ?? "",
          String(r.ourRank),
          String(r.totalShops),
          r.matchConfidence != null ? `${Math.round(r.matchConfidence * 100)}%` : "",
          r.priorityRank != null ? "да" : "",
        ]
          .map(csvEscape)
          .join(";"),
      );
    }
    // BOM so Excel opens Cyrillic correctly; ; delimiter for BG locale.
    const blob = new Blob(["﻿" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ceni-konkurenti-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button variant="secondary" size="sm" onClick={download} disabled={rows.length === 0}>
      <Icons.download /> Изнеси CSV
    </Button>
  );
}
