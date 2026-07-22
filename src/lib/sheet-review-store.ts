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
import type { DuplicateMatch } from "@/lib/catalog-dedup";

const KEY = "drinkbring:sheet-review:v1";

/** A parsed sheet row plus the duplicate-detection result the upload route
 *  attaches (an existing product this row may already be). */
export type ParsedSheetRow = SheetRow & {
  duplicate?: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
};

export type RowStatus =
  | "pending" // not yet acted on
  | "describing" // AI is writing the description
  | "review" // description ready, awaiting human confirm
  | "creating" // pushing to CloudCart
  | "created" // live as a draft in CloudCart
  | "error"; // last action failed

/** Independent state for the per-row image-generation panel. */
export type ImageStatus = "idle" | "generating" | "ready" | "error";

export type ReviewRow = {
  /** Stable local id (the row never moves between sessions). */
  id: string;
  name: string;
  sku: string | null;
  /** Original sheet group string, kept for reference / re-resolving. */
  category: string | null;
  /** Brand from the sheet's „Марка" column when it had one. Usually null:
   *  Frina's Microinvest exports carry no brand column, so the sibling lookup
   *  derives the brand from the product name instead. */
  brand?: string | null;
  /** Chosen CloudCart category id (prefilled by the auto-resolver). */
  categoryId: number;
  price: number | null;
  /** Sheet attributes (region, grape, vintage, volume, ABV) as a fact line for
   *  the description AI. Carried from the parsed row; absent on older states. */
  specs?: string | null;
  /** An existing catalog product this row may duplicate (best match), plus a
   *  couple of runner-ups. Attached by the upload route; absent on older states
   *  and when nothing matched. */
  duplicate?: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
  status: RowStatus;
  /** AI description, editable before push. */
  description: string;
  /** Storefront subheading (CloudCart short_description) — plain text, shop
   *  convention „Уиски Аберлор 10 г. 700 мл 40%“. Generated with the
   *  description, editable before push; absent on older persisted states. */
  subheading?: string;
  /** SEO meta description (CloudCart `seo_description`, ≤160 chars). Absent =
   *  "derive it from the description on create", which is what the server does
   *  anyway; only set once the operator types their own. */
  seoDescription?: string;
  error?: string;
  /** Non-fatal note, e.g. created but price/variant failed. */
  warn?: string;
  /** CloudCart product id once created. */
  productId?: number;
  /** Same-brand products the operator ticked to cross-link on create (max 6).
   *  Undefined = the panel hasn't resolved candidates for this row yet, which is
   *  different from `[]` ("looked, and she unticked them all"). */
  linkedIds?: number[];
  /** Brand the sibling lookup settled on, for the panel's header chip. */
  linkedBrand?: string | null;
  /** CloudCart vendor id shared by those siblings, sent along on create. */
  vendorId?: string | null;
  /** How many links the create actually wrote — the post-create confirmation. */
  linked?: number;
  /** Per-row image pipeline state (independent of `status`). */
  imageStatus?: ImageStatus;
  imageUrls?: string[];
  /** Durable URLs keyed by slide, filled progressively (clean+brand first, then
   *  the slow AI scene) so finished slides render while the scene is still going. */
  imageSlots?: Partial<Record<"clean" | "scene" | "brand", string>>;
  imageError?: string;
  /** Source reference photo DDG found, kept for diagnostics. */
  imageSource?: string;
};

export type ReviewState = {
  rows: ReviewRow[];
  mapping: ParseResult["mapping"];
  /** Source filename, shown in the page header. */
  fileName: string;
};

/** Payload the upload card writes before navigating. */
export type ParsedHandoff = {
  rows: ParsedSheetRow[];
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
