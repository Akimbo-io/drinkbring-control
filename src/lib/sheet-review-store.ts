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

/** The live shop's price/stock for a row whose Код matched a CloudCart variant.
 *  Attached by the upload route (best-effort). `null` on a row = we checked and
 *  the code is NOT in the shop (a genuinely new product); the field being absent
 *  on every row = the live check didn't run (offline / older state), so grouping
 *  falls back to treating everything as new, exactly like before. */
export type LiveMatch = {
  /** Live selling price in EUR (null when the variant carries no price). */
  price: number | null;
  /** Live stock count (<= 0 = storefront shows it out of stock). */
  qty: number | null;
  /** Parent CloudCart product id, for a future „open in shop" / update write. */
  productId: number | null;
};

/** A parsed sheet row plus the duplicate-detection result the upload route
 *  attaches (an existing product this row may already be). */
export type ParsedSheetRow = SheetRow & {
  duplicate?: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
  /** Live shop match by Код (see LiveMatch). Absent = not checked. */
  live?: LiveMatch | null;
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
  /** Showroom stock from the sheet's „Количество" column, when it had one.
   *  Sent as the variant quantity on create (unknown = 0 = out of stock while
   *  tracking is on), and tells „изчерпан онлайн, но го имам" apart from a
   *  genuine zero. */
  quantity?: number | null;
  /** Opt-out: when true, the created product does NOT track stock and stays
   *  buyable at any quantity. Default / false = tracking on, out of stock at 0
   *  (client decision 28 Oct 2026). Set per-product in the review drawer.
   *  Replaces the old `trackStock` flag, which older saved batches may still
   *  carry and which is now ignored. */
  sellWithoutStock?: boolean;
  /** Live shop price/stock for this Код (see LiveMatch). Absent = not checked;
   *  null = checked, not in the shop; object = already in the shop. */
  live?: LiveMatch | null;
  /** Sheet attributes (region, grape, vintage, volume, ABV) as a fact line for
   *  the description AI. Carried from the parsed row; absent on older states. */
  specs?: string | null;
  /** An existing catalog product this row may duplicate (best match), plus a
   *  couple of runner-ups. Attached by the upload route; absent on older states
   *  and when nothing matched. */
  duplicate?: DuplicateMatch | null;
  alternatives?: DuplicateMatch[];
  /** The reviewer's own call on duplicates, which beats the automatic check:
   *  "duplicate" = it's already in the shop, don't create it („Маркирай като
   *  дубликат"); "not-duplicate" = the match is wrong, it IS new. */
  dedupMark?: "duplicate" | "not-duplicate";
  /** Removed from the list by the reviewer („Премахни"). Only hides the row on
   *  this screen: nothing is deleted, nothing touches the shop, and „Върни"
   *  brings it back. */
  hidden?: boolean;
  /** ISO time the row was hidden, for the „Скрити" list. */
  hiddenAt?: string;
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
  /** Free-text problem notes about the generated images, keyed by slide
   *  (clean/scene/brand). Written from the image panel: the operator selects a
   *  specific photo and says in their own words what's wrong with it (wrong
   *  bottle, watermark, cut off…). Collected so the image pipeline's failures
   *  can be analysed and fixed. Absent / empty string on a slot = nothing
   *  flagged for that image. */
  imageIssues?: Partial<Record<"clean" | "scene" | "brand", string>>;
  /** Non-fatal note, e.g. created but price/variant failed. */
  warn?: string;
  /** CloudCart product id once created (or updated in place). */
  productId?: number;
  /** True when the push UPDATED an existing shop product (matched by Код)
   *  rather than creating a new one — drives „обновен" vs „създаден" wording. */
  updated?: boolean;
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
  /** Where the Марка slide came from: the team's uploaded logo, a found logo,
   *  the mark lifted off the label, or "typed" (the brand name in a font, the
   *  fallback when no real logo was found). Absent on rows generated before
   *  this was tracked. */
  brandSlideSource?: "uploaded" | "logo" | "label" | "typed";
  /** Brand the Марка slide and an uploaded logo are keyed on ("Johnnie Walker"). */
  brandSlideLabel?: string;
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

/* ---------------------------------------------------------------------------
   Grouping — which pile a row belongs to on the review screen (layout „Б").
   Pure functions so they can be unit-tested without the DOM.
--------------------------------------------------------------------------- */

// A cent of rounding is not a real price change.
const PRICE_EPS = 0.01;

export type RowDrift = {
  /** Sheet price → live price, when they meaningfully differ. */
  price: { from: number; to: number; delta: number } | null;
  /** Live stock is 0 while the showroom (sheet) still has some. */
  oos: boolean;
};

/** True once the row has produced something usable — a description or a slide. */
export function rowHasContent(row: ReviewRow): boolean {
  return (
    row.status === "review" ||
    !!row.description?.trim() ||
    row.imageStatus === "ready" ||
    !!row.imageUrls?.length ||
    !!(row.imageSlots && Object.keys(row.imageSlots).length)
  );
}

/** The generated images the operator wrote a problem note about, with the note
 *  text. Drives the „проблеми" count/filter and the ledger chip. A note is only
 *  counted when it has non-whitespace content. */
export function flaggedImages(
  row: ReviewRow,
): { slot: "clean" | "scene" | "brand"; note: string }[] {
  const notes = row.imageIssues;
  if (!notes) return [];
  return (["clean", "scene", "brand"] as const)
    .filter((k) => notes[k]?.trim())
    .map((k) => ({ slot: k, note: notes[k]!.trim() }));
}

/** The price/stock drift for a row already in the shop, or null when it isn't
 *  matched or nothing meaningfully differs. */
export function rowDrift(row: ReviewRow): RowDrift | null {
  const live = row.live;
  if (!live) return null; // not checked, or a genuinely new product
  let price: RowDrift["price"] = null;
  if (row.price != null && live.price != null && Math.abs(live.price - row.price) >= PRICE_EPS) {
    price = {
      from: row.price,
      to: live.price,
      delta: Math.round((live.price - row.price) * 100) / 100,
    };
  }
  const oos = (live.qty == null || live.qty <= 0) && (row.quantity ?? 0) > 0;
  if (!price && !oos) return null;
  return { price, oos };
}

/**
 * Is this row already in the shop by NAME (not by Код)?
 *   duplicate — the reviewer marked it, or the strict name check is sure
 *               (same brand + line + age + size): not new, don't create it.
 *   possible  — a near match a human should look at („Възможен дубликат").
 *               Rows saved before the strict check have no verdict; any old
 *               match on them lands here, never straight in „Нови".
 *   none      — nothing in the shop looks like it (or the reviewer said so).
 * A Код match is separate (`row.live`) and always wins in rowGroup.
 */
export type DedupState = "duplicate" | "possible" | "none";

export function dedupState(row: ReviewRow): DedupState {
  if (row.dedupMark === "duplicate") return "duplicate";
  if (row.dedupMark === "not-duplicate") return "none";
  const d = row.duplicate;
  if (!d) return "none";
  if (d.verdict === "same") return "duplicate";
  return "possible";
}

export type RowGroup =
  | "changed"
  | "ready"
  | "new"
  | "possible"
  | "duplicate"
  | "existing"
  | "created";

/**
 * Single-membership bucket for a row, in priority order:
 *   created   — already pushed to CloudCart (drops to the bottom)
 *   changed   — matched in the shop by Код, with a price/stock difference
 *   duplicate — the reviewer marked it as a duplicate (beats „ready")
 *   ready     — has a generated description or slides, waiting for approval
 *   existing  — matched in the shop by Код, nothing changed
 *   duplicate — no Код match, but the strict name check is sure it's in the shop
 *   possible  — looks like a shop product, a human should decide
 *   new       — nothing in the shop like it → create it
 * Hidden rows keep their group; the screen filters them out separately.
 */
export function rowGroup(row: ReviewRow): RowGroup {
  if (row.status === "created") return "created";
  if (rowDrift(row)) return "changed";
  if (row.dedupMark === "duplicate") return "duplicate";
  if (rowHasContent(row)) return "ready";
  if (row.live != null) return "existing";
  const dedup = dedupState(row);
  if (dedup === "duplicate") return "duplicate";
  if (dedup === "possible") return "possible";
  return "new";
}

/** The sheet volume cell the parser folded into `specs` („Обем: 0,75 л“), for
 *  the duplicate check's size rule. Null when the sheet had no volume column. */
export function rowVolume(row: Pick<ReviewRow, "specs">): string | null {
  const m = row.specs?.match(/Обем:\s*([^·]+)/);
  return m ? m[1].trim() : null;
}
