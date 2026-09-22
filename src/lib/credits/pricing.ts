/**
 * Credit pricing — the single source of truth for turning raw provider cost
 * (USD) into a credit charge. Tunable here without a DB migration.
 *
 * Pipeline:
 *   raw USD  →  ÷ FX (USD per EUR)  →  × (1 + margin)  →  ÷ creditValueEUR  →  ceil
 *
 * Convention: 1 credit = 0.01 EUR (100 credits = €1). Provider invoices are in
 * USD, so we convert to EUR first, then add the margin (token variance, retries
 * and the service premium), then round UP to whole credits.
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
/**
 * Margin over real cost. 0.2778 = 1.15 × (500/450) − 1: on top of the original
 * 15% base, charges carry a 500:450 service premium, so a €500 balance buys
 * the same volume of work a €450 balance bought at the old 15% rate.
 */
export const MARGIN = Number(process.env.CREDIT_MARGIN) || 0.2778;
/** One credit is worth this many EUR. 0.01 → 100 credits = €1. */
export const CREDIT_VALUE_EUR = 0.01;

export type MeteredAction =
  | "blog.generate"
  | "blog.image"
  | "blog.proofread"
  | "video.generate"
  | "news.digest"
  | "social.image"
  | "social.caption"
  | "social.plan"
  | "product.description"
  | "product.seo"
  | "description.refine"
  | "catalog.image";

// Raw provider cost in USD per action. Text figures MEASURED 2026-06-21 against
// the live APIs with real catalog data (the earlier estimates assumed Bulgarian
// tokenised at ~1 token/char and were 3-4x too high; the current tokenizer is
// far more efficient). gpt-image-2 verified at $0.165/image ($30/1M img-tokens).
// kie.ai ($0.04/image) is the one figure not API-verifiable (plan-based).
export const RAW_USD: Record<MeteredAction, number> = {
  "blog.generate": 0.09, // measured median $0.079 (range $0.076-0.097, n=3), claude-sonnet-4-6
  "blog.image": 0.43, // 2× gpt-image-2 ($0.165/img verified) + ref input + extract
  "blog.proofread": 0.05, // estimate: the article's prose in (~8k) and back out (~8k), claude-sonnet-4-6; measure after first runs
  "video.generate": 0.31, // storyboard ~$0.010 + 6× kie.ai GPT Image 2 2K @ $0.05 verified (TTS free)
  "news.digest": 0.03, // measured ~$0.030 (7.2k in / 0.5k out)
  "social.image": 0.03, // 1 kie.ai gpt4o-image (VERIFIED: 6 credits × $0.005)
  "social.caption": 0.005, // measured median $0.0045 (0.8k in / 0.16k out)
  "social.plan": 0.08, // estimate: ~12k in (220 products + calendar) / ~4k out, claude-sonnet-4-6; measure after first live runs
  "product.description": 0.009, // measured median $0.0084 (1.0k in / 0.38k out)
  "product.seo": 0.002, // meta only: same input, ~30 output tokens instead of 380
  "description.refine": 0.008, // measured median $0.0068 (1.0k in / 0.28k out)
  "catalog.image": 0.03, // one kie.ai image (scene, or clean via fallback); see UNIT_USD.kieImage
};

/** Per-unit provider costs, for runtime computation when the count varies. */
export const UNIT_USD = {
  gptImage: 0.165, // gpt-image-2 high 1536×1024 (VERIFIED: 5488 img-tokens × $30/1M)
  gptImageRefSurcharge: 0.05, // ref images as /edits input ($8/1M; estimate, not measured)
  extract: 0.002, // gpt-4o-mini product extraction
  storyboard: 0.01, // measured median $0.010 (346 in / ~700 out), claude-sonnet-4-6
  kieImage: 0.05, // one kie.ai GPT Image 2 at 2K 9:16 (VERIFIED 2026-07-06: 10 credits × $0.005/credit; 1K is 6cr but the video pipeline renders 2K)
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
  "blog.proofread": "Правописна проверка на статия",
  "video.generate": "Видео клип",
  "news.digest": "Новинарски дайджест",
  "social.image": "Изображение за пост",
  "social.caption": "AI текст за пост",
  "social.plan": "План за съдържание (месец)",
  "catalog.image": "Изображение за продукт",
  "product.description": "AI описание на продукт",
  "product.seo": "SEO описание на продукт",
  "description.refine": "Подобряване на описание",
  topup: "Захранване на сметката",
  adjust: "Корекция на баланса",
};

export function actionLabelBg(action: string): string {
  return ACTION_LABELS_BG[action] ?? action;
}
