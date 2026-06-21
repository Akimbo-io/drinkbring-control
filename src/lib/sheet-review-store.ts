/**
 * Browser-side hand-off + working state for the sheet-review flow.
 *
 * The upload card parses a file (server, mode=parse) then stashes the result
 * here and navigates to /catalog/review. The review page reads it back, and
 * re-saves on every edit/approval so a refresh restores exactly where you were.
 * Approved products live in CloudCart for good, so the only thing at risk if
 * the tab is closed is un-approved edits — which is the trade-off we picked.
 *
 * sessionStorage (not localStorage): scoped to the tab, cleared when it closes,
 * which is the right lifetime for a one-sitting review.
 */
import type { SheetRow, ParseResult } from "@/lib/sheet-parser";

const KEY = "drinkbring:sheet-review:v1";

export type RowStatus =
  | "pending" // not yet acted on
  | "describing" // AI is writing the description
  | "review" // description ready, awaiting human confirm
  | "creating" // pushing to CloudCart
  | "created" // live as a draft in CloudCart
  | "error"; // last action failed

/** Per-step state for the image pipeline, surfaced in the panel as a checklist. */
export type ImageStep = "source" | "slide1" | "slide2" | "slide3";
export type ImageStepStatus = "start" | "ok" | "skip" | "error";

/**
 * Generated 3-slide image set for a row. Lives in OUR app (media bucket URLs)
 * for review only — nothing reaches the live shop until a human approves.
 */
export type RowImages = {
  status: "running" | "ready" | "error";
  /** Resolved source photo URL (auto-found or manually supplied). */
  source?: string | null;
  /** 0..1 accuracy confidence of the auto-found source, null when unknown. */
  confidence?: number | null;
  slide1?: string; // product + reflection + badge
  slide2?: string; // brand logo (optional)
  slide3?: string; // lifestyle scene
  /** Live per-step status for the checklist UI. */
  steps?: Partial<Record<ImageStep, ImageStepStatus>>;
  /** Manual source the operator pasted, kept so a refresh restores it. */
  manualSource?: string;
  error?: string;
  warnings?: string[];
};

export type ReviewRow = {
  /** Stable local id (the row never moves between sessions). */
  id: string;
  name: string;
  sku: string | null;
  /** Original sheet group string, kept for reference / re-resolving. */
  category: string | null;
  /** Chosen CloudCart category id (prefilled by the auto-resolver). */
  categoryId: number;
  price: number | null;
  status: RowStatus;
  /** AI description, editable before push. */
  description: string;
  /** Generated image set, when the operator has run image generation. */
  images?: RowImages;
  error?: string;
  /** Non-fatal note, e.g. created but price/variant failed. */
  warn?: string;
  /** CloudCart product id once created. */
  productId?: number;
};

export type ReviewState = {
  rows: ReviewRow[];
  mapping: ParseResult["mapping"];
  /** Source filename, shown in the page header. */
  fileName: string;
};

/** Payload the upload card writes before navigating. */
export type ParsedHandoff = {
  rows: SheetRow[];
  mapping: ParseResult["mapping"];
  fileName: string;
};

export function saveHandoff(payload: ParsedHandoff): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(KEY, JSON.stringify({ kind: "parsed", ...payload }));
}

export function saveState(state: ReviewState): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(KEY, JSON.stringify({ kind: "state", ...state }));
}

export function clearReview(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(KEY);
}

/**
 * Read whatever is stored. Returns either a fresh hand-off from the upload card
 * (needs initialising into rows) or an already-initialised review state, or
 * null when there's nothing to review.
 */
export function readStored():
  | ({ kind: "parsed" } & ParsedHandoff)
  | ({ kind: "state" } & ReviewState)
  | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.kind === "parsed" || parsed?.kind === "state") return parsed;
    return null;
  } catch {
    return null;
  }
}
