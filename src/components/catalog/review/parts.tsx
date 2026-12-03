"use client";

/** Small shared pieces of the product review screen: labels, fields, buttons, the dialog frame. */
import * as React from "react";
import { cn } from "@/lib/cn";

/**
 * The review panel as a modal sheet. Native `<dialog>` on purpose: Esc-to-close,
 * focus trapping, the inert background and the top-layer scrim all come for
 * free. Body scroll-lock is the one thing it doesn't do, so that's here.
 */
export function ReviewDialog({
  open,
  onClose,
  children,
  label = "Преглед на продукта",
  fullScreenOnMobile = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Accessible name — the image lightbox reuses this dialog. */
  label?: string;
  /** Fill the whole phone screen (100dvh) instead of a centered card, so a tall
   *  panel's pinned footer never hides under the mobile browser bar. Centered
   *  card returns at `sm`+. The lightbox keeps its own centered chrome. */
  fullScreenOnMobile?: boolean;
  /** Override the panel chrome (the lightbox is transparent and narrower). */
  className?: string;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);

  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // A click that lands on the dialog element itself is a click on the
      // backdrop — anything inside targets a child.
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-label={label}
      /* `ink` is the warm paper token, `cream` the near-black ink — the names
         are inherited from the old dark theme, so the scrim is cream/… here. */
      className={cn(
        "m-auto max-w-none bg-surface p-0 text-cream shadow-[0_30px_60px_-22px_rgba(43,33,18,0.35)]",
        "backdrop:bg-cream/40 backdrop:backdrop-blur-[2px]",
        fullScreenOnMobile
          ? "h-[100dvh] w-screen border-0 max-sm:max-h-none sm:h-[92vh] sm:w-[min(72rem,94vw)] sm:rounded-2xl sm:border sm:border-line"
          : "w-[min(72rem,94vw)] rounded-2xl border border-line",
        className,
      )}
    >
      {children}
    </dialog>
  );
}

/* ---------------------------------------------------------------------------
   Panel building blocks
--------------------------------------------------------------------------- */
/** One uppercase section heading, so every block in the panel opens the same way. */
export function SectionLabel({
  icon: Icon,
  children,
  tone = "muted",
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  tone?: "muted" | "brass";
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em]",
        tone === "brass" ? "text-brass" : "text-cream-muted",
      )}
    >
      <Icon className="size-3.5" /> {children}
    </span>
  );
}

/** Editable field that reads like the storefront text it will become: a quiet
 *  well at rest, a real input on hover/focus. 16px on mobile (iOS auto-zoom). */
export const FIELD_BASE =
  "w-full rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-cream transition-colors " +
  "placeholder:text-cream-faint hover:border-line-strong hover:bg-surface-2/70 " +
  "focus:border-brass focus:bg-ink-2 focus:outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-60";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-cream-faint">
          {label}
        </span>
        {hint ? <span className="text-[10.5px] text-cream-faint/80">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}
