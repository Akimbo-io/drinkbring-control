/**
 * Credit pricing — the single source of truth for turning raw provider cost
 * (USD) into a credit charge. Tunable here without a DB migration.
 *
 * Pipeline:
 *   raw USD  →  ÷ FX (USD per EUR)  →  × (1 + margin)  →  ÷ creditValueEUR  →  ceil
 *
 * Convention: 1 credit = 0.01 EUR (100 credits = €1). Provider invoices are in
 * USD, so we convert to EUR first, then add a thin margin (covers Cyrillic token
 * variance and the occasional retry), then round UP to whole credits.
 *
 * Where the real call count is known at runtime (image count, enrich batch size,
 * video beats) we compute the charge from that via usdToCredits() instead of the
 * table, so the client is billed for what actually ran.
 *
 * This module is PURE (no DB, no server-only imports) so it can be imported by
 * client components for cost estimates and confirm dialogs.
 *
 * Raw costs come from the API cost analysis (2026-06-21).
 */

/** USD per 1 EUR. Provider bills USD; we charge in EUR-pegged credits. */
export const FX_USD_PER_EUR = Number(process.env.CREDIT_FX_USD_PER_EUR) || 1.08;
/** Thin margin over real cost (0.15 = +15%). */
export const MARGIN = Number(process.env.CREDIT_MARGIN) || 0.15;
/** One credit is worth this many EUR. 0.01 → 100 credits = €1. */
export const CREDIT_VALUE_EUR = 0.01;

export type MeteredAction =
  | "blog.generate"
  | "blog.image"
  | "video.generate"
  | "news.digest"
  | "social.image"
  | "social.caption"
  | "product.description"
  | "description.refine";

/** Measured raw provider cost in USD per action (cost analysis 2026-06-21). */
export const RAW_USD: Record<MeteredAction, number> = {
  "blog.generate": 0.34, // ~3.5k in / ~20k out Bulgarian, claude-sonnet-4-6
  "blog.image": 0.45, // 2× gpt-image-2 (high, 1536×1024) + ref input + extract
  "video.generate": 0.29, // storyboard + ~6 kie.ai images (ElevenLabs free tier)
  "news.digest": 0.15, // large feed input, short output
  "social.image": 0.04, // 1 kie.ai gpt4o-image
  "social.caption": 0.013, // ~1.1k in / ~600 out Bulgarian, claude-sonnet-4-6
  "product.description": 0.022, // 1 enrich call
  "description.refine": 0.025, // refine = enrich + the current text as extra input
};

/** Per-unit provider costs, for runtime computation when the count varies. */
export const UNIT_USD = {
  gptImage: 0.165, // one gpt-image-2 image, quality high, 1536×1024
  gptImageRefSurcharge: 0.055, // extra input billing per image on the /edits path
  extract: 0.002, // gpt-4o-mini product extraction
  storyboard: 0.046, // claude-sonnet-4-6 storyboard, max_tokens 2000
  kieImage: 0.04, // one kie.ai gpt4o-image
} as const;

/** Raw USD → whole credits (>= 1 when positive), after FX + margin. */
export function usdToCredits(rawUsd: number): number {
  if (!(rawUsd > 0)) return 0;
  const eur = rawUsd / FX_USD_PER_EUR;
  const withMargin = eur * (1 + MARGIN);
  return Math.max(1, Math.ceil(withMargin / CREDIT_VALUE_EUR));
}

/** Table price for an action, in whole credits. */
export function creditsFor(action: MeteredAction): number {
  return usdToCredits(RAW_USD[action]);
}

export type Charge = { credits: number; rawUsd: number; rawEur: number };

/** Full charge from a raw USD amount: credits + raw cost snapshot (USD + EUR). */
export function costOfUsd(rawUsd: number): Charge {
  return {
    credits: usdToCredits(rawUsd),
    rawUsd: Math.round(rawUsd * 10000) / 10000,
    rawEur: Math.round((rawUsd / FX_USD_PER_EUR) * 10000) / 10000,
  };
}

/** Full charge for a table action: credits + raw cost snapshot (USD + EUR). */
export function costOf(action: MeteredAction): Charge {
  return costOfUsd(RAW_USD[action]);
}

// Everything is denominated in EUR for the user. Internally the amount is an
// integer number of euro cents (1 = €0.01), which keeps money math exact and
// matches the bigint columns in db/036. The helpers below convert that internal
// cents amount to the EUR the user actually sees.

/** Internal cents amount → EUR number. */
export function creditsToEur(cents: number): number {
  return Math.round(cents * CREDIT_VALUE_EUR * 100) / 100;
}

/** EUR amount → internal cents (for the top-up form). */
export function eurToCredits(eur: number): number {
  return Math.round(eur / CREDIT_VALUE_EUR);
}

/** Format an internal cents amount as a EUR string, e.g. "€0.85". */
export function formatEur(cents: number): string {
  return `€${creditsToEur(cents).toFixed(2)}`;
}

/** Bulgarian labels for the ledger + confirm dialogs (informal, no em dashes). */
export const ACTION_LABELS_BG: Record<string, string> = {
  "blog.generate": "Генериране на статия",
  "blog.image": "Изображения за статия",
  "video.generate": "Видео клип",
  "news.digest": "Новинарски дайджест",
  "social.image": "Изображение за пост",
  "social.caption": "AI текст за пост",
  "product.description": "AI описание на продукт",
  "description.refine": "Подобряване на описание",
  topup: "Захранване на сметката",
  adjust: "Корекция на баланса",
};

export function actionLabelBg(action: string): string {
  return ACTION_LABELS_BG[action] ?? action;
}
