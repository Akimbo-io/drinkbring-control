/**
 * Blog polish pass — what runs over a generated article's structured doc
 * BEFORE it is rendered, and on demand over a stored doc („Провери правописа").
 *
 * Why it exists (Frina's review of the six live articles, 2026-09):
 *   1. The model repeats the same Bulgarian slips (летно → лятно, наряжи →
 *      нарежи, яйчени → яйчни, свинско врат → свински врат). Product copy has
 *      had a proofreading pass since July (copy-polish.ts); the blog had none.
 *   2. Her dash rule for the blog is space, short dash, space. The blog ran no
 *      dash cleanup at all, and the product-copy rule (dash → comma) is not
 *      what she asked for.
 *   3. Prices in leva slipped through („до 50 лева“) — the shop is in euro.
 *
 * Three layers, applied in this order by `polishDoc`:
 *   - `proofreadDoc`   one Claude call over the doc's prose fields (fail-soft:
 *                      a field is applied only if it passes `acceptProofread`).
 *   - glossary         the deterministic foreign-word swaps from copy-polish.
 *   - dashes           `normalizeBlogDashes`, last so nothing reintroduces one.
 *
 * The structural parts of the doc (product ids, block order, slug, tags,
 * category) are never touched: only the prose strings listed by
 * `collectTextFields` go in and come back.
 */
import sanitizeHtmlLib from "sanitize-html";
import { callClaude } from "@/lib/anthropic";
import { fixBulgarianGlossary } from "@/lib/copy-polish";
import type { BlogDoc } from "@/lib/blog-generate";

const MODEL = "claude-sonnet-4-6";

// ---------------------------------------------------------------------------
// Deterministic helpers (unit-tested in scripts/_blog-polish.test.mts)
// ---------------------------------------------------------------------------

const H = "[^\\S\\r\\n]"; // horizontal whitespace only — never merges lines

/**
 * Frina's rule for the blog: „спейс, късо тире, спейс“. Em dash (—),
 * horizontal bar (―) and the en dash (–) all become a spaced hyphen; a dash
 * between two digits is a range and gets a bare hyphen (40-43%).
 */
export function normalizeBlogDashes(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(new RegExp(`(\\d)${H}*[–—―]${H}*(\\d)`, "g"), "$1-$2")
    .replace(new RegExp(`${H}*[—―]${H}*`, "g"), " - ")
    .replace(new RegExp(`${H}*–${H}*`, "g"), " - ")
    .replace(new RegExp(`${H}{2,}`, "g"), " ");
}

/** A price still written in leva („50 лева“, „30 лв.“, „45лв“). */
export function levaMentions(text: string | null | undefined): number {
  if (!text) return 0;
  const re = /\d[\d\s.,]*\s*(?:лева|лв\.?)(?![\p{L}])/giu;
  return (text.match(re) ?? []).length;
}

/**
 * Inline-only HTML for the fields the model is allowed to bold inside
 * (FAQ answers, the snippet box). Anything block-level or scripty is dropped,
 * its text kept — so a `<strong>` renders as bold instead of as raw code.
 */
export function inlineHtml(input: string | null | undefined): string {
  if (!input) return "";
  return sanitizeHtmlLib(input, {
    allowedTags: ["strong", "b", "em", "i", "a", "br"],
    allowedAttributes: { a: ["href", "title", "target", "rel"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    nonTextTags: ["style", "script", "textarea", "option", "noscript"],
  }).trim();
}

/** Plain text for headings and card fields: every tag gone, words kept. */
export function stripTags(input: string | null | undefined): string {
  if (!input) return "";
  return input.replace(/<[^>]+>/g, "").replace(/[ \t]{2,}/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Doc ⇄ flat text map
// ---------------------------------------------------------------------------

type TextMap = Record<string, string>;

/** Every prose field of a doc as `path → text` (only non-empty strings). */
export function collectTextFields(doc: BlogDoc): TextMap {
  const out: TextMap = {};
  const put = (path: string, v: unknown) => {
    if (typeof v === "string" && v.trim()) out[path] = v;
  };
  put("title", doc.title);
  put("meta_title", doc.meta_title);
  put("meta_description", doc.meta_description);
  put("snippet_answer", doc.snippet_answer);
  put("intro_html", doc.intro_html);
  put("closing_html", doc.closing_html);
  (doc.blocks ?? []).forEach((b, i) => {
    if (b.type === "section") {
      put(`blocks.${i}.heading`, b.heading);
      put(`blocks.${i}.html`, b.html);
    } else if (b.type === "product") {
      put(`blocks.${i}.best_for`, b.best_for);
      put(`blocks.${i}.intro_html`, b.intro_html);
    } else if (b.type === "recipe") {
      put(`blocks.${i}.name`, b.name);
      put(`blocks.${i}.ingredients`, b.ingredients);
      put(`blocks.${i}.glass`, b.glass);
      (b.steps ?? []).forEach((s, j) => put(`blocks.${i}.steps.${j}`, s));
    }
  });
  (doc.faq ?? []).forEach((qa, i) => {
    put(`faq.${i}.q`, qa.q);
    put(`faq.${i}.a`, qa.a);
  });
  return out;
}

/** A deep copy of `doc` with the given `path → text` values written back. */
export function applyTextFields(doc: BlogDoc, fields: TextMap): BlogDoc {
  const copy = JSON.parse(JSON.stringify(doc)) as BlogDoc;
  for (const [path, value] of Object.entries(fields)) {
    const parts = path.split(".");
    let cur: unknown = copy;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur === null || typeof cur !== "object") {
        cur = null;
        break;
      }
      cur = (cur as Record<string, unknown>)[parts[i]];
    }
    if (cur && typeof cur === "object") {
      (cur as Record<string, unknown>)[parts[parts.length - 1]] = value;
    }
  }
  return copy;
}

/** Apply `fn` to every prose field. */
function mapTextFields(doc: BlogDoc, fn: (s: string) => string): BlogDoc {
  const fields = collectTextFields(doc);
  const next: TextMap = {};
  for (const [k, v] of Object.entries(fields)) next[k] = fn(v);
  return applyTextFields(doc, next);
}

// ---------------------------------------------------------------------------
// Proofread (Claude) with a strict acceptance gate
// ---------------------------------------------------------------------------

const PLACEHOLDER_TOKEN_RE = /[\[(]\s*данни\s*:[^\])]*[\])]/giu;

/**
 * Which proofread fields are safe to apply. A field is accepted only when the
 * reply is a string, keeps exactly the same `<` / `>` counts (no tag added or
 * lost), keeps every [ДАННИ: …] token verbatim, and stays within ±35 % of the
 * original length (or ±20 chars for short fields). Everything else is rejected
 * and the original text stays.
 */
export function acceptProofread(
  before: TextMap,
  after: Record<string, unknown>,
): { accepted: TextMap; rejected: string[] } {
  const accepted: TextMap = {};
  const rejected: string[] = [];
  const count = (s: string, ch: string) => s.split(ch).length - 1;
  const tokens = (s: string) => (s.match(PLACEHOLDER_TOKEN_RE) ?? []).sort().join("|");
  for (const [path, orig] of Object.entries(before)) {
    const v = after[path];
    if (typeof v !== "string" || !v.trim()) continue; // missing → keep original silently
    const core = v.trim();
    const origCore = orig.trim();
    if (core === origCore) continue; // whitespace-only differences are not edits
    const slack = Math.max(20, Math.round(origCore.length * 0.35));
    // A first letter that changes case is never a spelling fix: in rendered
    // articles the first letter often lives in its own drop-cap <span>, so
    // "етните" → "Етните" would show as "ЛЕтните" on the page.
    const caseFlip =
      core[0] !== origCore[0] && core[0]?.toLowerCase() === origCore[0]?.toLowerCase();
    const ok =
      !caseFlip &&
      count(core, "<") === count(origCore, "<") &&
      count(core, ">") === count(origCore, ">") &&
      count(core, "&") === count(origCore, "&") &&
      tokens(core) === tokens(origCore) &&
      Math.abs(core.length - origCore.length) <= slack;
    if (!ok) {
      rejected.push(path);
      continue;
    }
    // Keep the original's surrounding whitespace: in rendered HTML a leading
    // space is what separates this text from the inline tag before it.
    const lead = orig.slice(0, orig.length - orig.trimStart().length);
    const trail = orig.slice(orig.trimEnd().length);
    accepted[path] = lead + core + trail;
  }
  return { accepted, rejected };
}

const PROOF_SYSTEM = `Ти си коректор на български език за блога на онлайн магазин за алкохол, вино и шоколад.
Получаваш части от статия (понякога с HTML тагове). Всяка част започва с ред „@@ключ“ и продължава до следващия такъв ред. Поправяш САМО езиковите грешки във всяка част и връщаш всички части в СЪЩИЯ формат: ред „@@ключ“, после поправеният текст.

ПОПРАВИ:
- правописни и печатни грешки (напр. „летно парти“ → „лятно парти“, „наряжи“ → „нарежи“, „яйчени“ → „яйчни“, „свинско врат“ → „свински врат“, „пресаляват“ → „пресоляват“, „изключително напитка“ → „изключителна напитка“, „джинджифилово бира“ → „джинджифилова бира“)
- граматика и съгласуване по род, число и член
- чуждици и калки от руски или английски, заменени с книжовната българска дума („рум“ → „ром“, „виски“ → „уиски“)
- пунктуация и двойни интервали

НЕ ПРАВИ:
- не пренаписвай изречения, които са правилни; не сменяй думи със синоними
- не променяй факти: числа, години, проценти, цени, имена на продукти, марки и линкове
- не сменяй тона, стила или дължината
- не махай, не добавяй и не променяй HTML тагове, атрибути и HTML entities (&nbsp;, &#9733; и подобни остават точно както са)
- не махай и не добавяй абзаци или изречения
- не пипай текст в скоби от вида [ДАННИ: …] — той остава дословно
- не превеждай латински имена на продукти и марки
- не сменяй кавичките и тиретата (те се уеднаквяват отделно)

Правопис по официалния правописен речник на БАН: „коригирам“ (не „корегирам“), „придавам аромат“ (не „предавам“).
Ако в дадена част няма грешки, върни я непроменена. Върни ВСИЧКИ части, само тях, без обяснения и без markdown ограждане.`;

/** `path → text` as the delimited block the proofreader reads and writes. */
export function encodeTextBlocks(map: TextMap): string {
  return Object.entries(map)
    .map(([k, v]) => `@@${k}\n${v}`)
    .join("\n");
}

/** Parse the proofreader's reply back into `path → text`. Unknown keys are dropped. */
export function decodeTextBlocks(text: string, known: Iterable<string>): Record<string, string> {
  const keys = new Set(known);
  const out: Record<string, string> = {};
  const body = text.replace(/^```[a-z]*[ \t]*$/gim, "");
  const re = /^@@(\S+)[ \t]*\r?\n?/gm;
  let m: RegExpExecArray | null;
  const marks: Array<{ key: string; start: number; end: number }> = [];
  while ((m = re.exec(body))) marks.push({ key: m[1], start: m.index, end: m.index + m[0].length });
  marks.forEach((mk, i) => {
    if (!keys.has(mk.key)) return;
    const next = marks[i + 1]?.start ?? body.length;
    out[mk.key] = body.slice(mk.end, next).replace(/\r?\n$/, "");
  });
  return out;
}

export type ProofreadResult = {
  doc: BlogDoc;
  /** Prose fields the proofreader changed and the gate accepted. */
  changed: number;
  /** Fields the proofreader changed but the gate refused (kept original). */
  rejected: string[];
  /** Set when the call failed outright — the doc is returned unchanged. */
  error?: string;
};

/**
 * One Claude call over the doc's prose. Fail-soft: any failure (network,
 * malformed JSON) returns the doc unchanged with `error` set; individual
 * fields that fail the acceptance gate keep their original text.
 */
export async function proofreadDoc(doc: BlogDoc): Promise<ProofreadResult> {
  const before = collectTextFields(doc);
  if (Object.keys(before).length === 0) return { doc, changed: 0, rejected: [] };
  const r = await proofreadTextMap(before);
  return {
    doc: applyTextFields(doc, r.accepted),
    changed: Object.keys(r.accepted).length,
    rejected: r.rejected,
    ...(r.error ? { error: r.error } : {}),
  };
}

/**
 * The proofreader over any `path → text` map (a doc's fields, or the text
 * segments of an already-rendered article). Returns only the accepted
 * changes; on a failed call `accepted` is empty and `error` says why.
 */
export async function proofreadTextMap(
  before: TextMap,
): Promise<{ accepted: TextMap; rejected: string[]; error?: string }> {
  if (Object.keys(before).length === 0) return { accepted: {}, rejected: [] };
  try {
    const raw = await callClaude({
      system: PROOF_SYSTEM,
      user: encodeTextBlocks(before),
      model: MODEL,
      maxTokens: 16_000,
    });
    return acceptProofread(before, decodeTextBlocks(raw, Object.keys(before)));
  } catch (e) {
    return { accepted: {}, rejected: [], error: (e as Error).message };
  }
}

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

export type PolishResult = { doc: BlogDoc; notes: string[] };

/**
 * Proofread (optional) → glossary → dashes. `notes` are Bulgarian one-liners
 * for the article's warnings list when something did not fully work.
 */
export async function polishDoc(
  doc: BlogDoc,
  opts: { proofread?: boolean } = {},
): Promise<PolishResult> {
  const notes: string[] = [];
  let next = doc;
  if (opts.proofread !== false) {
    const pr = await proofreadDoc(next);
    next = pr.doc;
    if (pr.error) notes.push(`правописната проверка не мина (${pr.error.slice(0, 80)})`);
    if (pr.rejected.length) notes.push(`правопис: ${pr.rejected.length} полета оставени без промяна (несигурна поправка)`);
  }
  next = mapTextFields(next, (s) => normalizeBlogDashes(fixBulgarianGlossary(s)));
  return { doc: next, notes };
}
