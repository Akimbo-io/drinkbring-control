/**
 * Copy polish for already-generated product descriptions.
 *
 * Frina's review of the sommelier copy: the TONE is right, but three things:
 *   1. It drifts into invented / Russian-English words — „рум“ for „ром“,
 *      wrong gender agreement („зряла банан“ → „зрял банан“). Needs a real
 *      Bulgarian proofread, not a rewrite (the content is good).
 *   2. Every description should end with a short call-to-action (varied, so it
 *      isn't duplicate content) with a price/availability hook — good for SEO.
 *   3. It should cite that the facts come from the producer's official site.
 *
 * This runs as a light PASS over existing copy (proofread + append), so the
 * approved sommelier text is preserved, not regenerated. Idempotent: it strips a
 * previously-appended CTA/source before re-appending, so re-runs don't stack.
 */
import { callClaude } from "@/lib/anthropic";
import { stripEmDashes } from "@/lib/sanitize";

const MODEL = "claude-sonnet-4-6";

/**
 * Deterministic safety net for the specific foreign-word slips the model makes,
 * applied AFTER the proofread so nothing slips through. Cyrillic word boundaries
 * use Unicode letter lookarounds because JS `\b` does not work on Cyrillic.
 * Kept deliberately tiny — only clearly-wrong, unambiguous swaps.
 */
const GLOSSARY: Array<[RegExp, string]> = [
  [/(?<![\p{L}\p{N}])рум(?![\p{L}\p{N}])/giu, "ром"], // English "rum" → Bulgarian "ром"
  [/(?<![\p{L}\p{N}])виски(?![\p{L}\p{N}])/giu, "уиски"], // Russian "виски" → Bulgarian "уиски"
];

export function fixBulgarianGlossary(text: string): string {
  let out = text;
  for (const [re, to] of GLOSSARY) {
    out = out.replace(re, (m) => (m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? to[0].toUpperCase() + to.slice(1) : to));
  }
  // collapse double spaces the model leaves between sentences
  return out.replace(/ {2,}/g, " ").replace(/[ \t]+\n/g, "\n");
}

const PROOF_SYSTEM = `Ти си коректор на български език за онлайн магазин за алкохол, вино и шоколад. Получаваш готово продуктово описание и поправяш САМО езиковите грешки. Текстът е с експертен, сомелиерски тон — запази го точно такъв.

ПОПРАВИ:
- правописни грешки и печатни грешки
- граматика и съгласуване по род, число и член (напр. „зряла банан“ → „зрял банан“)
- чуждици и калки от руски или английски, заменени с утвърдената КНИЖОВНА българска дума (напр. „рум“ → „ром“, „виски“ → „уиски“, „кеш“, „сторидж“ и подобни измислени думи). Използвай само реални български думи.
- членуване, предлози, пунктуация, двойни интервали

НЕ ПРАВИ:
- не пренаписвай изречения, които вече са правилни
- не добавяй, не махай и не променяй факти (години, проценти, съставки, региони, награди)
- не сменяй тона, стила или дължината
- не махай и не добавяй абзаци
- не добавяй призиви за покупка, цени или името на магазина

Върни САМО поправения текст, без обяснения, без кавички, без markdown.`;

/** Proofread one description's Bulgarian. Fail-soft: returns the input on any
 *  error so a polish run never loses copy. */
export async function proofreadBulgarian(description: string): Promise<string> {
  const src = description.trim();
  if (!src) return description;
  try {
    const out = await callClaude({ system: PROOF_SYSTEM, user: src, model: MODEL });
    const cleaned = stripEmDashes(out).trim();
    // Guard against a model that "helpfully" returns an empty or truncated blob.
    return cleaned.length >= src.length * 0.6 ? cleaned : src;
  } catch {
    return src;
  }
}

/**
 * Call-to-action templates. Varied on purpose (duplicate CTAs across 189 pages
 * are bad SEO), each carrying a price/availability hook in Frina's spirit
 * („на топ цена“, „разумна цена“, „влезе напоследък“, „отлична цена“). `{n}` is
 * the product's Bulgarian name; the seed (SKU) picks one stably.
 */
// Gender-safe on purpose: no „го/я/то“ referring to the product (the name can be
// masculine „ром“, feminine „водка“ or neuter „уиски“, so a fixed pronoun would
// mis-agree on a third of the catalog).
const CTA_TEMPLATES: Array<(n: string) => string> = [
  (n) => `Поръчайте ${n} на отлична цена в DrinkBring, с бърза доставка до адрес.`,
  (n) => `${n} вече е в наличност в DrinkBring — поръчайте на разумна цена.`,
  (n) => `Открийте ${n} на топ цена в DrinkBring и поръчайте още днес.`,
  (n) => `${n} се предлага на достъпна цена в DrinkBring, с доставка до дома ви.`,
  (n) => `Възползвайте се от отличната цена на ${n} в DrinkBring.`,
  (n) => `Купете ${n} на изгодна цена в DrinkBring, с доставка в цялата страна.`,
];

function seedFrom(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Strip volume/ABV noise off the subheading so the CTA reads as a clean name:
 *  „Ликьор Мари Бризар Банан 700 мл 25%“ → „Ликьор Мари Бризар Банан“;
 *  „Ликьор Амаро Рамацоти 1/30“ → „Ликьор Амаро Рамацоти“. */
export function cleanProductLabel(subheading: string | null, fallbackName: string): string {
  const base = (subheading ?? fallbackName ?? "").trim();
  const cleaned = base
    .replace(/\s+\d+([.,]\d+)?\s*\/\s*\d+([.,]\d+)?\s*$/i, "") // trailing „1/30“ volume/abv shorthand
    // „700 мл“ / „1 л“ — Cyrillic-safe boundary (JS \b is dead on Cyrillic), longest unit first
    .replace(/\s+\d+([.,]\d+)?\s*(мл|ml|cl|сл|л|l)(?![\p{L}\p{N}])/giu, "")
    .replace(/\s+\d+([.,]\d+)?\s*%/g, "") // „25%“
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || base || fallbackName;
}

export function buildCta(label: string, seedKey: string): string {
  const t = CTA_TEMPLATES[seedFrom(seedKey) % CTA_TEMPLATES.length];
  return t(label);
}

/** Source-citation footer. Cites the producer/brand by name so the reader knows
 *  where the facts come from (Frina: „дописва че информацията е взета от
 *  официалния сайт на ... кой точно“). */
export function buildSourceNote(brand: string | null, fallbackName: string): string {
  const who = (brand ?? "").trim() || fallbackName.trim();
  return `Информацията за продукта е взета от официалния сайт на ${who}.`;
}

// Markers to detect + strip a previously-appended CTA/source (idempotent re-runs).
const SOURCE_RE = /\n*Информацията за продукта е взета от официалния сайт[^\n]*\.?\s*$/i;
const CTA_RE = new RegExp(
  "\\n*(?:Поръчайте|Открийте|Възползвайте се|Купете|[^\\n]*вече е в наличност|[^\\n]*се предлага на достъпна цена)[^\\n]*DrinkBring[^\\n]*\\.?\\s*$",
  "i",
);

function stripAppended(description: string): string {
  let d = description.replace(SOURCE_RE, "").trimEnd();
  d = d.replace(CTA_RE, "").trimEnd();
  return d;
}

export type PolishInput = {
  sku: string;
  name: string;
  subheading: string | null;
  brand: string | null;
  description: string;
};

/**
 * Polish one product's copy: proofread the Bulgarian, then append a varied CTA
 * and a source note as their own final paragraphs. Returns the new description
 * (plain text with blank-line paragraph breaks — the same shape the field
 * already stores). `proofread:false` skips the LLM pass (glossary only) for a
 * fast/cheap dry preview.
 */
export async function polishProductCopy(
  p: PolishInput,
  opts: { proofread?: boolean; cta?: boolean } = {},
): Promise<string> {
  const proofread = opts.proofread !== false;
  const base = stripAppended(p.description.trim());
  const corrected = fixBulgarianGlossary(proofread ? await proofreadBulgarian(base) : base).trimEnd();
  const label = cleanProductLabel(p.subheading, p.name);
  const source = buildSourceNote(p.brand, label);
  // `cta:false` for products that are NOT sold online (cigars: in-store only),
  // where „поръчайте с доставка“ would be a false promise.
  if (opts.cta === false) return `${corrected}\n\n${source}`;
  const cta = buildCta(label, p.sku);
  return `${corrected}\n\n${cta}\n\n${source}`;
}
