"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";

/**
 * STEP 2 · "Избери стил" — four presentational render-style templates.
 *
 * HONESTY: the /api/studio/generate pipeline accepts ONLY { product, beats }.
 * It has NO `style` parameter and picks its own scenes, so the style chosen
 * here is COSMETIC — it drives the preview chip and the step hint, but it is
 * NOT sent in the POST body and does NOT change the rendered video. The UI
 * exists for fidelity with the approved mockup; see video-studio.tsx start().
 */

export type StudioStyle = {
  id: string;
  label: string;
  description: string;
  /** Tailwind gradient classes for the 9:16 tile + the preview frame. */
  tile: string;
};

export const STUDIO_STYLES: StudioStyle[] = [
  {
    id: "drops",
    label: "Капки и лед",
    description: "Запотена бутилка, бавно падащи капки и кубчета лед.",
    tile: "bg-[radial-gradient(120%_80%_at_30%_20%,#6c4a4a,#241814)]",
  },
  {
    id: "min",
    label: "Минимал",
    description: "Чист фон, фокус само върху бутилката и цената.",
    tile: "bg-[linear-gradient(165deg,#3a352e,#191512)]",
  },
  {
    id: "lux",
    label: "Луксозен фон",
    description: "Топло осветление, златни акценти, премиум усещане.",
    tile: "bg-[linear-gradient(160deg,#3a2f1c,#1a130a)]",
  },
  {
    id: "cocktail",
    label: "Коктейл рецепта",
    description: "Кратки стъпки за коктейл с продукта, текст на екрана.",
    tile: "bg-[radial-gradient(120%_90%_at_70%_30%,#5a3a2a,#1c1410)]",
  },
];

export function StyleChooser({
  selectedId,
  onSelect,
}: {
  selectedId: string;
  onSelect: (style: StudioStyle) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Стил на видеото"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {STUDIO_STYLES.map((s) => {
        const selected = s.id === selectedId;
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onSelect(s)}
            className={cn(
              "group flex flex-col overflow-hidden rounded-lg border bg-surface text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-ink",
              selected
                ? "border-brass ring-2 ring-brass/40"
                : "border-line hover:border-line-strong",
            )}
          >
            <div
              className={cn(
                "relative flex aspect-[9/16] max-h-[148px] items-end p-2.5",
                s.tile,
              )}
            >
              <span
                className={cn(
                  "absolute right-2 top-2 grid size-[22px] place-items-center rounded-full border",
                  selected
                    ? "border-white bg-brass text-white"
                    : "border-white/35 bg-black/35 text-white",
                )}
              >
                {selected ? <Icons.check className="size-3" /> : null}
              </span>
              <span className="display text-[11px] font-medium text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.5)]">
                {s.label}
              </span>
            </div>
            <span className="block px-3 pb-3 pt-2.5">
              <span className="block text-[13.5px] font-medium text-cream">
                {s.label}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-cream-faint">
                {s.description}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
