/**
 * Bulgarian proofread gate for blog articles (Frina, 11 Sep): every article
 * passes a spelling/grammar check before it reaches the shop, on first publish
 * AND on every update of a live article.
 *
 * Products have `proofreadBulgarian` (copy-polish.ts), which returns the whole
 * rewritten text. An article is 30–80 KB of styled HTML with product cards and
 * JSON-LD, so here the model only returns a short list of exact
 * { wrong → right } fixes, and code applies them to visible text (+ JSON-LD
 * strings + title/SEO fields). Markup, links, prices and product cards can
 * never be touched by the model, and the reply stays small and fast.
 *
 * Model: BLOG_PROOFREAD_MODEL (default claude-opus-5-5), adaptive thinking,
 * explicit effort, structured JSON output. No temperature/top_p/prefill.
 */
import { createHash } from "node:crypto";
import { callClaude, type ClaudeEffort } from "@/lib/anthropic";
import { cleanBlogPlainText, mapHtmlText, polishBlogHtml } from "@/lib/blog-text";

const DEFAULT_MODEL = "claude-opus-5-5";
const EFFORT: ClaudeEffort = "medium";

export function proofreadModel(): string {
  return process.env.BLOG_PROOFREAD_MODEL?.trim() || DEFAULT_MODEL;
}

const SYSTEM = `Ти си коректор на български език за блога на онлайн магазин за алкохол, вино и шоколад (DrinkBring). Получаваш текста на статия и връщаш САМО списък с конкретни поправки на езикови грешки.

ТЪРСИ:
- правописни и печатни грешки (напр. „летно“ → „лятно“, „корегира“ → „коригира“, „наряжи“ → „нарежи“)
- съгласуване по род, число и член (напр. „свинско врат“ → „свински врат“, „изключително напитка“ → „изключителна напитка“, „зряла банан“ → „зрял банан“)
- пълен/кратък член, предлози, калки и измислени думи от руски или английски („рум“ → „ром“, „виски“ → „уиски“)
- пунктуация само когато е явна грешка

НЕ ПИПАЙ:
- имена на продукти, марки, места и хора (дори да са на латиница)
- факти, числа, цени, проценти
- стила, тона и правилните изречения – не пренаписвай, само поправяй грешки
- тиретата (вече са нормализирани)

ФОРМАТ НА ПОПРАВКА:
- "wrong" е ТОЧНО копие на откъс от текста (символ по символ), 1–6 думи, достатъчно дълъг, за да е еднозначен
- "right" е същият откъс с поправката
- без HTML, кавички „"“ и обяснения
Ако няма грешки, върни празен списък.`;

const SCHEMA = {
  type: "object",
  properties: {
    corrections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          wrong: { type: "string" },
          right: { type: "string" },
        },
        required: ["wrong", "right"],
        additionalProperties: false,
      },
    },
  },
  required: ["corrections"],
  additionalProperties: false,
};

export type Correction = { wrong: string; right: string };

export type ArticleText = {
  title: string;
  meta_title: string | null;
  meta_description: string | null;
  body_html: string;
};

/** Visible text of the body: text nodes only (no markup, CSS, JSON-LD). */
function visibleText(html: string): string {
  const parts: string[] = [];
  mapHtmlText(html, (t) => {
    const s = t.replace(/\s+/g, " ").trim();
    if (s) parts.push(s);
    return t;
  });
  return parts.join("\n");
}

/** Stable fingerprint of what the reader sees — lets publish/update skip a
 *  second (paid) proofread when nothing changed since the last one. */
export function articleFingerprint(a: ArticleText): string {
  return createHash("sha256")
    .update([a.title, a.meta_title ?? "", a.meta_description ?? "", a.body_html].join("\u0000"))
    .digest("hex")
    .slice(0, 32);
}

/** Drop anything that is not a small, safe, word-level fix. */
function usable(c: Correction): boolean {
  const w = c.wrong ?? "";
  const r = c.right ?? "";
  if (!w.trim() || !r.trim() || w === r) return false;
  if (w.length > 120 || r.length > w.length * 2 + 20) return false; // not a rewrite
  return !/[<>&"\\]/.test(w + r); // never touch markup / entities / JSON escapes
}

/** Ask the model for fixes. Throws on any API/parse failure (the caller gates). */
export async function findCorrections(a: ArticleText): Promise<Correction[]> {
  const user = [
    `ЗАГЛАВИЕ: ${a.title}`,
    `SEO ЗАГЛАВИЕ: ${a.meta_title ?? ""}`,
    `SEO ОПИСАНИЕ: ${a.meta_description ?? ""}`,
    "",
    "ТЕКСТ НА СТАТИЯТА:",
    visibleText(a.body_html),
  ].join("\n");
  const out = await callClaude({
    system: SYSTEM,
    user,
    model: proofreadModel(),
    maxTokens: 16000,
    adaptiveThinking: true,
    effort: EFFORT,
    jsonSchema: SCHEMA,
    refusalFallback: true,
  });
  const parsed = JSON.parse(out) as { corrections?: Correction[] };
  return (parsed.corrections ?? []).filter(usable);
}

/** Apply fixes to visible text, JSON-LD strings and the title/SEO fields. */
export function applyCorrections(
  a: ArticleText,
  fixes: Correction[],
): { article: ArticleText; applied: Correction[] } {
  const applied: Correction[] = [];
  const fix = (s: string): string => {
    let out = s;
    for (const c of fixes) {
      if (out.includes(c.wrong)) {
        out = out.split(c.wrong).join(c.right);
        if (!applied.includes(c)) applied.push(c);
      }
    }
    return out;
  };
  const article: ArticleText = {
    title: fix(a.title),
    meta_title: a.meta_title == null ? null : fix(a.meta_title),
    meta_description: a.meta_description == null ? null : fix(a.meta_description),
    body_html: mapHtmlText(a.body_html, fix, fix),
  };
  return { article, applied };
}

/** Same fixes over the stored generator doc, so a later re-render keeps them. */
export function applyCorrectionsToDoc<T>(doc: T, fixes: Correction[]): T {
  const walk = (v: unknown, key: string): unknown => {
    if (typeof v === "string") {
      if (key === "slug") return v;
      let out = v;
      for (const c of fixes) out = out.split(c.wrong).join(c.right);
      return out;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    return v;
  };
  return walk(doc, "") as T;
}

/** Deterministic pass on all shop-bound fields (dashes, <strong>, known slips). */
export function polishArticle(a: ArticleText): ArticleText {
  return {
    title: cleanBlogPlainText(a.title),
    meta_title: a.meta_title == null ? null : cleanBlogPlainText(a.meta_title),
    meta_description: a.meta_description == null ? null : cleanBlogPlainText(a.meta_description),
    body_html: polishBlogHtml(a.body_html),
  };
}
