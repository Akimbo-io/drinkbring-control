"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import { Icons } from "@/components/ui/icons";
import { STUDIO_STYLES, type StudioStyle } from "@/lib/studio-styles";

/**
 * STEP 2 · "Избери стил" — four render-style templates.
 *
 * The chosen style id IS sent to /api/studio/generate and changes both the
 * image grade and the story structure of the rendered video (see
 * tools/content-studio/pipeline/styles.json). The tiles show real generated
 * frames from each style's exact prompt suffix; the gradient is only the
 * loading/404 backdrop.
 */

export { STUDIO_STYLES, type StudioStyle };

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
                "relative flex aspect-[9/16] max-h-[148px] items-end overflow-hidden p-2.5",
                s.tile,
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={s.preview}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover"
              />
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/60 to-transparent"
              />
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
              <span className="display relative text-[11px] font-medium text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.5)]">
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
