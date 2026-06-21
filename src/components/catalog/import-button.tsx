"use client";

/**
 * Header "Внеси ценови лист" — promotes the import affordance to the page header
 * per the 02 mockup. There's no separate import endpoint to call from here; the
 * real flow lives in <SheetUploadCard/> (POST /api/catalog/upload-sheet →
 * /catalog/review). So this button scrolls to and focuses that dropzone instead
 * of duplicating its logic — one source of truth for parsing/upload.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icons";

export const SHEET_UPLOAD_ANCHOR = "sheet-upload";

export function ImportSheetButton() {
  const onClick = () => {
    const el = document.getElementById(SHEET_UPLOAD_ANCHOR);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    // Move focus to the dropzone so a keyboard user lands on it too.
    const zone = el.querySelector<HTMLElement>('[role="button"]');
    zone?.focus({ preventScroll: true });
  };
  return (
    <Button variant="secondary" onClick={onClick}>
      <Icons.upload /> Внеси ценови лист
    </Button>
  );
}
