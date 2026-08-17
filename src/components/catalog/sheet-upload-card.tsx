"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Icons } from "@/components/ui/icons";
import { saveHandoff, type ParsedSheetRow } from "@/lib/sheet-review-store";
import type { ParseResult } from "@/lib/sheet-parser";

type State = { phase: "idle" } | { phase: "parsing" } | { phase: "error"; message: string };

/**
 * Dropzone entry point. Parses the file (server, no external writes) and the
 * route saves it as a „За одобрение" batch, so the upload is findable later and
 * every edit persists server-side. We then route to that batch's review screen.
 *
 * When the batch could not be saved (queue table missing / Supabase down) the
 * route returns `batchId: null` and we fall back to the old in-browser hand-off
 * so an upload still works — just without the durable queue entry.
 */
export function SheetUploadCard() {
  const router = useRouter();
  const [state, setState] = React.useState<State>({ phase: "idle" });
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inFlight = React.useRef(false);

  const handleFile = React.useCallback(
    async (file: File) => {
      if (inFlight.current) return;
      if (!file.name.match(/\.(xls|xlsx)$/i)) {
        setState({ phase: "error", message: "Моля, качи .xls или .xlsx файл." });
        return;
      }

      inFlight.current = true;
      setState({ phase: "parsing" });
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/catalog/upload-sheet", { method: "POST", body: form });
        const data = (await res.json().catch(() => ({}))) as
          | { rows: ParsedSheetRow[]; mapping: ParseResult["mapping"]; batchId: string | null }
          | { error: string };

        if (!res.ok || "error" in data) {
          throw new Error(("error" in data && data.error) || `HTTP ${res.status}`);
        }

        if (data.batchId) {
          router.push(`/catalog/queue/${data.batchId}`);
          return;
        }
        // Fallback: no durable batch, keep the one-tab working copy.
        saveHandoff({ rows: data.rows, mapping: data.mapping, fileName: file.name });
        router.push("/catalog/review");
      } catch (e) {
        setState({ phase: "error", message: (e as Error).message || "Непозната грешка" });
        inFlight.current = false;
        if (inputRef.current) inputRef.current.value = "";
      }
      // On success we navigate away, so we intentionally leave inFlight set.
    },
    [router],
  );

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Качване на продукти от файл</CardTitle>
          <CardDescription>
            Качи Excel файл (.xls / .xlsx). Файлът се запазва автоматично в{" "}
            <strong className="text-cream-muted">„За одобрение“</strong> и се отваря таблица за преглед, където
            редактираш и одобряваш всеки продукт поотделно. Промените се пазят, така че можеш да спреш и да
            продължиш по-късно. Нищо не се изпраща в CloudCart на този етап.
          </CardDescription>
        </div>
        <Icons.sheet className="text-brass size-5" />
      </CardHeader>
      <CardContent className="space-y-4">
        {state.phase === "parsing" ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-cream-muted">
            <Icons.loader className="size-4 animate-spin text-brass" />
            Разчитане на файла…
          </div>
        ) : (
          <>
            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
              onDrop={onDrop}
              onDragOver={(e) => e.preventDefault()}
              className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line hover:border-brass/60 bg-ink-2/40 hover:bg-ink-2/70 transition-colors cursor-pointer py-6 px-6 text-center"
            >
              <Icons.upload className="size-7 text-cream-faint" />
              <p className="text-sm text-cream-muted">
                Плъзни файл тук или{" "}
                <span className="text-brass underline underline-offset-2">избери от устройството</span>
              </p>
              <p className="text-[11px] text-cream-faint">Поддържани: .xls, .xlsx</p>
            </div>
            <input ref={inputRef} type="file" accept=".xls,.xlsx" className="sr-only" onChange={onFileChange} />
            {state.phase === "error" ? (
              <p role="alert" className="text-xs text-danger">
                {state.message}
              </p>
            ) : null}
          </>
        )}

        <p className="text-[11px] text-cream-faint border-t border-line/50 pt-3">
          Продуктите се добавят като <strong className="text-cream-muted">чернови</strong>. Валентин добавя снимки,
          след което публикува от CloudCart. Нищо не става видимо в магазина автоматично.
        </p>
      </CardContent>
    </Card>
  );
}
