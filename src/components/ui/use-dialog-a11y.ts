"use client";

/**
 * Accessibility hook for the app's hand-rolled fixed-overlay modals
 * (fixed inset-0 backdrop div + inner panel — see catalog/push-modal.tsx).
 * Not for Radix/portal dialogs; those bring their own focus management.
 *
 * Usage:
 *   const { panelRef, panelProps } = useDialogA11y({ onClose, titleId: "push-title" });
 *   <div className="fixed inset-0 ..." onClick={onClose}>
 *     <div ref={panelRef} {...panelProps} onClick={(e) => e.stopPropagation()}>
 *       <h2 id="push-title">…</h2>
 *
 * Provides: initial focus inside the panel, Tab/Shift+Tab focus trap,
 * Escape-to-close, focus restore to the opener on close, and a body
 * scroll lock while open. Pass enabled: false to suspend all of it
 * (e.g. while a destructive operation is mid-flight and closing must
 * go through an explicit confirm instead).
 */

import * as React from "react";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

function getFocusable(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((el) => el.getClientRects().length > 0);
}

export function useDialogA11y(options: {
  onClose: () => void;
  titleId: string;
  enabled?: boolean;
}): {
  panelRef: React.RefObject<HTMLDivElement | null>;
  panelProps: {
    role: "dialog";
    "aria-modal": "true";
    "aria-labelledby": string;
  };
} {
  const { onClose, titleId, enabled = true } = options;
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  // Track the latest onClose so the main effect doesn't re-run (and
  // re-steal focus) every time the caller re-renders with a new closure.
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (!enabled) return;
    const panel = panelRef.current;
    if (!panel) return;

    // Remember the opener, then move focus into the dialog.
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const first = getFocusable(panel)[0];
    if (first) {
      first.focus();
    } else {
      panel.tabIndex = -1;
      panel.focus();
    }

    // Scroll-lock the page behind the dialog. If another layer already
    // locked it, that layer owns the restore — leave it alone.
    const previousOverflow = document.body.style.overflow;
    const alreadyLocked = previousOverflow === "hidden";
    if (!alreadyLocked) document.body.style.overflow = "hidden";

    // Escape closes; Tab / Shift+Tab cycle within the panel.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = getFocusable(panel);
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const active = document.activeElement;
      const index =
        active instanceof HTMLElement ? focusable.indexOf(active) : -1;
      if (event.shiftKey) {
        // Wrap backwards from the first element (or from outside the panel).
        if (index <= 0) {
          event.preventDefault();
          focusable[focusable.length - 1].focus();
        }
      } else if (index === -1 || index === focusable.length - 1) {
        // Wrap forwards from the last element (or from outside the panel).
        event.preventDefault();
        focusable[0].focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (!alreadyLocked) document.body.style.overflow = previousOverflow;
      // Give focus back to whatever opened the dialog, if it still exists.
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [enabled]);

  const panelProps = React.useMemo(
    () =>
      ({
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": titleId,
      }) as const,
    [titleId],
  );

  return { panelRef, panelProps };
}
