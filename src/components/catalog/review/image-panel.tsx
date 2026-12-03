"use client";

/** The pictures panel in the product drawer: generate, upload, flag a problem, full-size view. */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";
import type { ReviewRow } from "@/lib/sheet-review-store";
import { ReviewDialog, SectionLabel, FIELD_BASE, Field } from "@/components/catalog/review/parts";

/* ---------------------------------------------------------------------------
   Per-row image-generation panel
--------------------------------------------------------------------------- */
/** Human labels for the three image slides. One source of truth, shared by the
 *  image panel, the note editor and the ledger's problem chip. */
export const SLOT_LABELS: Record<"clean" | "scene" | "brand", string> = {
  clean: "Студио",
  brand: "Марка",
  scene: "Сцена",
};

const IMAGE_SLOTS: {
  key: "clean" | "scene" | "brand";
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "clean", label: SLOT_LABELS.clean, icon: Icons.wine },
  { key: "brand", label: SLOT_LABELS.brand, icon: Icons.stamp },
  { key: "scene", label: SLOT_LABELS.scene, icon: Icons.image },
];

export type SlotKey = "clean" | "scene" | "brand";

export function ImagePanel({
  row,
  onGenerate,
  onGenerateSlide,
  onUploadSource,
  onUploadBrandLogo,
  onPatch,
}: {
  row: ReviewRow;
  onGenerate: (manualSource?: string) => void;
  onGenerateSlide: (slide: SlotKey, manualSource?: string) => Promise<void>;
  onUploadSource: (file: File) => Promise<string>;
  onUploadBrandLogo: (file: File) => Promise<void>;
  onPatch: (patch: Partial<ReviewRow>) => void;
}) {
  const status = row.imageStatus ?? "idle";
  // Optional pasted source. Empty = auto-search (works locally; blocked in the
  // cloud, where pasting a link is the way to generate).
  const [manual, setManual] = React.useState("");
  // Which single slot is regenerating on its own (the per-slot buttons). Kept
  // apart from row.imageStatus, which the „всички" flow uses, so redoing just the
  // scene never blanks the finished studio + brand tiles.
  const [busySlot, setBusySlot] = React.useState<SlotKey | null>(null);
  // The operator's own photo: use it exactly as sent (skip the white-studio
  // composite) when ticked; otherwise it goes through the house style.
  const [asIs, setAsIs] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  // Which image the operator is writing a problem note about (null = editor
  // closed). Clicking a photo's flag opens its note field below the grid.
  const [flagSlot, setFlagSlot] = React.useState<SlotKey | null>(null);
  // Write/clear a free-text problem note for one image. Empty text drops the
  // key so the flag clears; the whole `imageIssues` object is persisted with
  // the rest of the row (batch PATCH / sessionStorage) automatically.
  const setImageIssue = (slot: SlotKey, text: string) => {
    const next: Partial<Record<SlotKey, string>> = { ...(row.imageIssues ?? {}) };
    if (text.trim()) next[slot] = text;
    else delete next[slot];
    onPatch({ imageIssues: next });
  };
  // Clicked slide, shown full-size in the lightbox below (was a new browser tab).
  const [preview, setPreview] = React.useState<{ url: string; label: string } | null>(null);
  const go = () => onGenerate(manual.trim() || undefined);
  // Prefer the progressive slots; fall back to the old flat urls array (rows
  // generated before per-slot tracking) by its [clean, scene, brand] order.
  const slots =
    row.imageSlots && Object.keys(row.imageSlots).length
      ? row.imageSlots
      : row.imageUrls?.length
        ? { clean: row.imageUrls[0], scene: row.imageUrls[1], brand: row.imageUrls[2] }
        : {};
  const generating = status === "generating";
  const started = generating || status === "ready" || Object.keys(slots).length > 0;
  // Regenerate one slide, spinning only that tile. Ignored while the whole-panel
  // run or another single slot is already working, so two jobs can't race on the
  // same row.
  const genSlot = async (slide: SlotKey) => {
    if (busySlot || generating) return;
    setBusySlot(slide);
    try {
      await onGenerateSlide(slide, manual.trim() || undefined);
    } catch {
      // The error is surfaced on the row (imageError); the spinner clears below.
    } finally {
      setBusySlot(null);
    }
  };

  // Upload the operator's own photo, set it as the row's source, and redraw the
  // two slides that depend on the bottle photo. Brand is never touched. Reuses
  // onGenerateSlide so each tile shows the existing per-slot spinner (busySlot).
  const onPickFile = async (file: File | undefined) => {
    if (!file || uploading || busySlot || generating) return;
    setUploading(true);
    try {
      const url = await onUploadSource(file); // POSTs + persists imageSource
      if (asIs) {
        // Hero = the photo exactly as sent; only the scene is AI-drawn from it.
        onPatch({ imageSlots: { ...(row.imageSlots ?? {}), clean: url } });
        setBusySlot("scene");
        try {
          await onGenerateSlide("scene", url);
        } finally {
          setBusySlot(null);
        }
      } else {
        // House style: redraw the studio shot and the scene from the photo.
        for (const slide of ["clean", "scene"] as SlotKey[]) {
          setBusySlot(slide);
          try {
            await onGenerateSlide(slide, url);
          } finally {
            setBusySlot(null);
          }
        }
      }
    } catch {
      // Both onUploadSource and onGenerateSlide surface their own failures on the
      // row (imageError), so there is nothing to do here but stop the spinner.
    } finally {
      setUploading(false);
    }
  };

  // Upload the brand's real logo. Only the Марка tile spins (busySlot); the
  // studio and scene slides are untouched.
  const onPickLogo = async (file: File | undefined) => {
    if (!file || uploading || busySlot || generating) return;
    setUploading(true);
    setBusySlot("brand");
    try {
      await onUploadBrandLogo(file);
    } catch {
      // Surfaced on the row (imageError) by onUploadBrandLogo.
    } finally {
      setBusySlot(null);
      setUploading(false);
    }
  };
  // The Марка slide is only the brand name typed in a font: ask for the real logo.
  const brandIsTyped = Boolean(slots.brand) && row.brandSlideSource === "typed";

  return (
    <section className="md:sticky md:top-0">
      <header className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <SectionLabel icon={Icons.image}>Снимки</SectionLabel>
        {status === "ready" ? (
          <button
            type="button"
            onClick={go}
            className="-mx-2 -my-2 flex items-center gap-1.5 rounded px-2 py-2 text-[11px] text-cream-faint transition-colors hover:text-brass"
          >
            <Icons.refresh className="size-3" /> Регенерирай
          </button>
        ) : null}
      </header>

      {/* Storefront order: the first slide is the product's main photo, so it
          gets the hero and the other two sit under it as thumbs. Empty slots
          stay visible — the slot IS the explanation of what you'll get. */}
      <div className="grid grid-cols-2 gap-2">
        {IMAGE_SLOTS.map((s, i) => {
          const u = slots[s.key];
          const hero = i === 0;
          const busy = busySlot === s.key;
          return (
            <div key={s.key} className={cn("relative min-w-0 space-y-1.5", hero && "col-span-2")}>
              {u ? (
                <button
                  type="button"
                  onClick={() => setPreview({ url: u, label: s.label })}
                  title={`${s.label} — виж голяма`}
                  className={cn(
                    "group relative block w-full overflow-hidden rounded-lg border border-line bg-surface-2/40 transition-colors hover:border-brass",
                    "aspect-square",
                  )}
                >
                  {/* Remote Storage URLs — plain <img> avoids Next/Image domain config.
                      object-contain (not cover) so the square slide is shown whole,
                      never cropped. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={s.label} className="size-full bg-white object-contain" />
                  <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-cream/70 py-1 text-[10px] text-ink opacity-0 transition-opacity group-hover:opacity-100">
                    <Icons.eye className="size-3" /> Виж
                  </span>
                </button>
              ) : (
                <div
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border bg-surface-2/30",
                    "aspect-square",
                    busy || generating ? "border-line" : "border-dashed border-line-strong",
                  )}
                >
                  {busy || generating ? (
                    <Icons.loader className="size-5 animate-spin text-brass" />
                  ) : (
                    <>
                      <s.icon className={cn("text-cream-faint/70", hero ? "size-7" : "size-5")} />
                      {/* Generate JUST this slide. The scene leans on the studio
                          slide as its source, so „само сцената" works even in the
                          cloud where the auto image-search is blocked. */}
                      <button
                        type="button"
                        onClick={() => genSlot(s.key)}
                        className="mt-0.5 inline-flex min-h-9 items-center gap-1 rounded-md border border-line-strong bg-surface-2/60 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass sm:min-h-0 sm:px-2 sm:py-1 sm:text-[9.5px]"
                      >
                        <Icons.sparkles className="size-3" /> Генерирай
                      </button>
                    </>
                  )}
                </div>
              )}
              {/* Regenerating a FILLED slot: dim it and spin over the old image,
                  which stays visible so the tile reads as „working", not empty. */}
              {u && busy ? (
                <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-ink/45">
                  <Icons.loader className="size-6 animate-spin text-brass" />
                </div>
              ) : null}
              {/* Regenerate JUST this slide — mirror of the flag, top-left corner. */}
              {u && !busy && !generating ? (
                <button
                  type="button"
                  onClick={() => genSlot(s.key)}
                  aria-label={`Генерирай наново „${s.label}"`}
                  title={`Генерирай наново „${s.label}"`}
                  className="absolute left-1.5 top-1.5 z-10 inline-flex size-9 items-center justify-center rounded-md border border-line bg-cream/85 text-ink/70 shadow-sm transition-colors hover:bg-cream hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass sm:size-7"
                >
                  <Icons.refresh className="size-3.5" />
                </button>
              ) : null}
              {/* Flag THIS image — a corner button (sibling of the preview button,
                  never nested) that opens its free-text note editor below. Amber
                  once a note exists, so a flagged photo reads at a glance. */}
              {u ? (
                <button
                  type="button"
                  onClick={() => setFlagSlot(s.key)}
                  aria-label={`Отбележи проблем с „${s.label}"`}
                  title={`Отбележи проблем с „${s.label}"`}
                  className={cn(
                    "absolute right-1.5 top-1.5 z-10 inline-flex size-9 items-center justify-center rounded-md border shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass sm:size-7",
                    row.imageIssues?.[s.key]?.trim()
                      ? "border-warning bg-warning text-ink"
                      : "border-line bg-cream/85 text-ink/70 hover:bg-cream hover:text-ink",
                  )}
                >
                  <Icons.flag className="size-3.5" />
                </button>
              ) : null}
              <div className="truncate text-center text-[10.5px] font-medium uppercase tracking-[0.08em] text-cream-muted">
                <span className="mono-num text-brass">{i + 1}</span> {s.label}
              </div>
            </div>
          );
        })}
      </div>

      {/* Истинското лого на марката: качва се веднъж и се ползва за всички
          продукти от тази марка (brand-logos/<марка>.png). Жълто, когато
          слайдът „Марка" е само името, написано с шрифт. */}
      <div
        className={cn(
          "mt-3 space-y-2 rounded-lg border p-2.5",
          brandIsTyped
            ? "border-warning/40 bg-warning/5"
            : "border-dashed border-line-strong bg-surface-2/20",
        )}
      >
        <input
          ref={logoInputRef}
          type="file"
          accept="image/png,image/svg+xml,image/jpeg,image/webp,.svg"
          className="hidden"
          onChange={(e) => {
            onPickLogo(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {brandIsTyped ? (
          <p className="flex items-start gap-1.5 text-[11px] leading-snug text-warning">
            <Icons.alert className="mt-px size-3.5 shrink-0" />
            Не намерихме истинското лого, качи го веднъж и ще се ползва за всички продукти от тази марка.
          </p>
        ) : null}
        <button
          type="button"
          disabled={uploading || busySlot != null || generating}
          onClick={() => logoInputRef.current?.click()}
          className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-2/60 px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:opacity-50 sm:min-h-0"
        >
          {uploading && busySlot === "brand" ? (
            <Icons.loader className="size-3.5 animate-spin" />
          ) : (
            <Icons.stamp className="size-3.5" />
          )}
          Качи лого на марката
        </button>
        <p className="text-[10.5px] leading-snug text-cream-faint">
          {row.brandSlideSource === "uploaded" && row.brandSlideLabel
            ? `Ползва се каченото лого на „${row.brandSlideLabel}“ за всички продукти от марката.`
            : "PNG, SVG, JPG или WebP, най-добре тъмно лого на прозрачен или бял фон."}
        </p>
      </div>

      {/* Качи своя снимка, прегенерира студийната снимка и сцената от нея.
          Марката не се пипа (тя идва от името на бранда, не от снимката). */}
      <div className="mt-3 space-y-2 rounded-lg border border-dashed border-line-strong bg-surface-2/20 p-2.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            onPickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={uploading || busySlot != null || generating}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface-2/60 px-2 py-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted transition-colors hover:border-brass hover:text-brass disabled:opacity-50"
        >
          {uploading ? (
            <Icons.loader className="size-3.5 animate-spin" />
          ) : (
            <Icons.upload className="size-3.5" />
          )}
          Качи своя снимка
        </button>
        <label className="flex cursor-pointer items-center gap-2 text-[10.5px] text-cream-faint">
          <input
            type="checkbox"
            checked={asIs}
            onChange={(e) => setAsIs(e.target.checked)}
            className="size-3.5 accent-brass"
          />
          Използвай точно както е качена (без студийна обработка)
        </label>
      </div>

      {/* Free-text problem note for the flagged image. Opens under the grid when
          a photo's flag is clicked; saved on the row, so it survives closing the
          drawer and is collected for later analysis of what the pipeline got
          wrong. */}
      {flagSlot ? (
        <div className="mt-3 space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
              <Icons.flag className="size-3.5" /> Проблем с „{SLOT_LABELS[flagSlot]}“
            </span>
            <button
              type="button"
              onClick={() => setFlagSlot(null)}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-cream-faint transition-colors hover:text-cream"
            >
              <Icons.x className="size-3" /> Затвори
            </button>
          </div>
          <textarea
            key={flagSlot}
            autoFocus
            value={row.imageIssues?.[flagSlot] ?? ""}
            onChange={(e) => setImageIssue(flagSlot, e.target.value)}
            placeholder="Какво не е наред с тази снимка? напр. грешна бутилка, воден знак, отрязана…"
            rows={2}
            className={cn(FIELD_BASE, "resize-y text-base sm:text-[12px]")}
          />
          {row.imageIssues?.[flagSlot]?.trim() ? (
            <button
              type="button"
              onClick={() => setImageIssue(flagSlot, "")}
              className="flex items-center gap-1 text-[10.5px] text-cream-faint transition-colors hover:text-danger"
            >
              <Icons.x className="size-3" /> Премахни бележката
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Full-size preview, in-app. Same native <dialog> as the review panel, so
          Esc/backdrop-close and focus trapping come for free; it stacks in the
          top layer above the panel it opens from. */}
      <ReviewDialog
        open={preview !== null}
        onClose={() => setPreview(null)}
        label={preview ? `${preview.label} — преглед` : "Преглед на снимка"}
        className="w-[min(44rem,92vw)] border-0 bg-transparent shadow-none"
      >
        {preview ? (
          <figure className="m-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={preview.url}
              alt={preview.label}
              className="block max-h-[78vh] w-full rounded-xl bg-white object-contain"
            />
            <figcaption className="mt-2.5 flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-cream-muted">
                {preview.label}
              </span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="flex items-center gap-1 rounded px-2 py-1.5 text-[11px] text-cream-muted transition-colors hover:text-brass"
              >
                <Icons.x className="size-3.5" /> Затвори
              </button>
            </figcaption>
          </figure>
        ) : null}
      </ReviewDialog>

      {!started ? (
        <div className="mt-3.5 space-y-2.5 border-t border-line pt-3.5">
          <Field label="Връзка към снимка" hint="по избор">
            <input
              type="url"
              inputMode="url"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="https://…"
              className={cn(FIELD_BASE, "text-base sm:text-[12px]")}
            />
          </Field>
          <Button variant="secondary" size="sm" className="w-full" onClick={go}>
            <Icons.sparkles className="size-3.5" /> Генерирай снимките
          </Button>
          {status === "error" && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[11.5px] text-danger">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="text-[10.5px] leading-snug text-cream-faint">
            Студио и Марка излизат веднага, Сцена (AI) отнема няколко минути. Без връзка снимката се търси по име (работи локално).
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-1.5">
          {(status === "ready" || status === "error") && row.imageError ? (
            <p className="flex items-start gap-1.5 text-[10.5px] text-warning">
              <Icons.alert className="mt-px size-3 shrink-0" /> {row.imageError}
            </p>
          ) : null}
          <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-cream-faint">
            {generating ? (
              <>
                <Icons.loader className="mt-px size-3 shrink-0 animate-spin text-brass" />
                Студио и Марка са готови. Сцената (AI) се генерира, обикновено 1 до 5 минути (най-много 8).
              </>
            ) : (
              <>
                <Icons.check className="mt-px size-3 shrink-0 text-success" />
                Готово. Кликни върху снимка, за да я видиш голяма.
              </>
            )}
          </p>
        </div>
      )}
    </section>
  );
}
