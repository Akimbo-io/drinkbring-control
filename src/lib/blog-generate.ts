/**
 * Blog generation pipeline (Агент 03 — SEO блог).
 *
 *   brief → shortlist (LIVE products table) → Claude draft (structured JSON)
 *         → render (product cards from catalog truth + JSON-LD) → review gate
 *         → blog_posts row (status=draft)
 *
 * Anti-hallucination guarantee, ported from the Mac build: the model NEVER
 * emits product names, prices or images. Code selects a vetted shortlist of
 * real in-stock products, the model only *chooses* which 2–3 to feature (by
 * ID) and writes prose around them; every card is rendered from the products
 * table — real name, real € price, real photo, real „Купи“ URL. An ID the
 * model invents is dropped with a warning.
 *
 * Differences from the Mac/Python version (all upgrades):
 *   - live Supabase catalog (3,059 rows) instead of a 840-row CSV snapshot
 *   - Claude instead of Gemini (same key/model family as the news digest)
 *   - product card links point at the REAL product URL, not a placeholder
 *   - hero images come from kie.ai (same engine as /social) in a second step
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  BANNED_PHRASES,
  POST_TYPES,
  TYPE_GROUPS,
  buildSystemPrompt,
  buildUserBrief,
  isCigarBrief,
  seasonFor,
  slugify,
  type BlogBrief,
  type ShortlistProduct,
} from "@/lib/blog-standard";
import { sanitizeCopy } from "@/lib/sanitize";
import { SOMMELIER_VOICE_BG, COPY_BANS_BG, EMPHASIS_RULE_BG } from "@/lib/copy-style";
import { isLiveMode } from "@/lib/app-settings";
import { updateBlogPost } from "@/lib/cloudcart";

const MODEL = "claude-sonnet-4-6";
const ANTHROPIC_VERSION = "2023-06-01";
// Bulgarian is token-hungry (Cyrillic ≈1 token/char): a 2,800-word roundup
// with HTML + JSON escaping runs ~18-22k output tokens. 16k truncated mid-JSON.
const MAX_TOKENS = 28000;

const SHORTLIST_SIZE = 12;

// Brand palette — sampled live from drinkbring.com theme.css (do not guess).
const ACCENT = "#f05423";
const TEXT = "#202020";
const MUTED = "#666666";
const LIGHT_BG = "#f7f7f7";
const BORDER = "#e8e8e8";

// Editorial-premium palette for the article components.
// Display serif for headings, product/recipe cards and quotes. Merriweather
// (chosen by the client) carries full Cyrillic; FONT_LINKS below loads it on the
// live blog. Georgia stays as the fallback if the web font ever fails to load.
const SERIF = "'Merriweather', Georgia, 'Times New Roman', serif";
// Google Fonts stylesheet injected at the very top of the article body.
// CloudCart passes raw HTML through (the same path the JSON-LD <script> rides),
// so the <link> reaches the storefront; if it's stripped, SERIF degrades to Georgia.
const FONT_LINKS =
  `  <link rel="preconnect" href="https://fonts.googleapis.com">\n` +
  `  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n` +
  `  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Merriweather:ital,wght@0,400;0,700;1,400&display=swap">`;
const INK = "#16181d"; // dark ground for the recipe card
const BRASS = "#caa45e"; // brass accent on dark
const BRASS_DK = "#8a6528"; // brass text on light (AA: 5.03:1 on PAPER)
const CREAM = "#f6efe1";
const PAPER = "#fbf9f5"; // warm off-white for inset blocks
// CTA button keeps a deeper orange so white label text clears AA (5.15:1);
// the brand orange ACCENT stays for decorative borders/rules (non-text uses).
const CTA = "#c63d12";
// Inline emphasis colour for <strong>/<b> in the prose. Frina wants the key
// terms in orange so each article reads as bespoke. A deep brand orange
// (Tailwind orange-700) that clears AA on white for bold body text (~4.9:1);
// the brighter ACCENT (#f05423) would fail AA at 17px bold, so it stays for
// decorative rules only.
const EMPH = "#c2410c";

const SITE_URL = "https://drinkbring.com";
/** Statutory BGN/EUR rate — dual display is required by law during 2026. */
const BGN_PER_EUR = 1.95583;

// ---------------------------------------------------------------------------
// Model output shape
// ---------------------------------------------------------------------------
export type DocBlock =
  | { type: "section"; heading?: string; html?: string }
  | { type: "product"; id: number; best_for?: string; intro_html?: string }
  | { type: "recipe"; name?: string; ingredients?: string; glass?: string; steps?: string[] };

export type BlogDoc = {
  title: string;
  slug?: string;
  meta_title?: string;
  meta_description?: string;
  category?: string;
  tags?: string[];
  intro_html?: string;
  snippet_answer?: string;
  blocks?: DocBlock[];
  faq?: Array<{ q: string; a: string }>;
  closing_html?: string;
};

export type GenerateResult = {
  ok: boolean;
  id: number | null;
  slug?: string;
  title?: string;
  warnings: string[];
  wordCount: number;
  productsUsed: number;
  error?: string;
};

// ---------------------------------------------------------------------------
// 1. Shortlist — vetted candidates from the LIVE catalog
// ---------------------------------------------------------------------------

/**
 * Sample/miniature bottles („миниатюра", „mini", 50–200ml, 5–20cl) make a poor
 * roundup pick — a "best whisky for a gift" article shouldn't feature a 50ml
 * mini just because it's the cheapest. Drop them from the pool. Full bottles
 * (500ml+) and litre/„л" formats are kept.
 */
function isMiniature(name: string): boolean {
  const n = name.toLowerCase();
  if (/миниатюр|\bmini\b/.test(n)) return true;
  const ml = n.match(/(\d+(?:[.,]\d+)?)\s*(?:мл|ml)(?![а-яa-z])/);
  if (ml) {
    const v = parseFloat(ml[1].replace(",", "."));
    if (v > 0 && v <= 200) return true;
  }
  const cl = n.match(/(\d+(?:[.,]\d+)?)\s*cl(?![а-яa-z])/);
  if (cl) {
    const v = parseFloat(cl[1].replace(",", "."));
    if (v > 0 && v <= 20) return true;
  }
  return false;
}

export async function shortlist(typeGroups: string[]): Promise<ShortlistProduct[]> {
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("needs SUPABASE_SERVICE_ROLE_KEY configured");

  const patterns = typeGroups.flatMap((g) => TYPE_GROUPS[g] ?? []);
  let q = sb
    .from("products")
    .select("id, name, category, price, image, url")
    .not("image", "is", null)
    .gt("price", 0)
    .eq("availability", "InStock");
  if (patterns.length > 0) {
    q = q.or(patterns.map((p) => `category.ilike.${p}`).join(","));
  }
  const { data, error } = await q.order("price", { ascending: true }).limit(2000);
  if (error) throw new Error(`shortlist query failed: ${error.message}`);

  type Row = { id: number; name: string | null; category: string | null; price: number; image: string | null; url: string | null };
  const pool: ShortlistProduct[] = ((data ?? []) as Row[])
    .filter((r) => r.name && r.url)
    .map((r) => ({
      id: r.id,
      name: r.name as string,
      category: r.category ?? "",
      priceEur: Number(r.price),
      image: r.image as string,
      url: r.url as string,
    }));

  // Drop miniatures/samples — but never strand the caller with <2 candidates:
  // if filtering would leave too few (a tiny category that's mostly minis),
  // fall back to the unfiltered pool.
  const full = pool.filter((p) => !isMiniature(p.name));
  const usable = full.length >= 2 ? full : pool;

  // Spread across price tiers (the pool is price-sorted) so the article can
  // offer budget + premium picks — same sampling as the Python original.
  if (usable.length <= SHORTLIST_SIZE) return usable;
  const step = usable.length / SHORTLIST_SIZE;
  return Array.from({ length: SHORTLIST_SIZE }, (_, i) => usable[Math.floor(i * step)]);
}

// ---------------------------------------------------------------------------
// 2. Claude call (same REST pattern as news-digest.ts)
// ---------------------------------------------------------------------------
/** Hit max_tokens — a retry at the same cap would truncate again. */
class TruncatedError extends Error {}

/**
 * Models writing long HTML-in-JSON occasionally emit, INSIDE string values:
 *   - literal control chars (raw newlines/tabs) — legal between tokens,
 *     fatal inside strings;
 *   - unescaped ASCII quotes (closing a Bulgarian „…“ pair with " instead
 *     of “) — terminates the string early.
 * Walk the text tracking in-string state. A '"' inside a string only counts
 * as the terminator when the next non-whitespace char is structural
 * (, : } ] or end-of-text) — otherwise it must be content, so escape it.
 */
function repairJsonStrings(s: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        let j = i + 1;
        while (j < chars.length && /\s/.test(chars[j])) j++;
        const next = j < chars.length ? chars[j] : "";
        if (next === "" || next === "," || next === ":" || next === "}" || next === "]") {
          inString = false;
          out += ch;
        } else {
          out += '\\"'; // content quote, not a terminator
        }
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += ch === "\n" ? "\\n" : ch === "\t" ? "\\t" : ch === "\r" ? "" : " ";
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function extractJson(text: string): BlogDoc {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error(`model response has no JSON object: ${text.slice(0, 160)}`);
  }
  const slice = text.slice(start, end + 1);
  let parsed: BlogDoc;
  try {
    parsed = JSON.parse(slice) as BlogDoc;
  } catch {
    try {
      parsed = JSON.parse(repairJsonStrings(slice)) as BlogDoc;
    } catch (e2) {
      // Show WHERE it breaks, not just that it broke.
      const m = /position (\d+)/.exec((e2 as Error).message);
      const pos = m ? Number(m[1]) : -1;
      const ctx = pos >= 0 ? slice.slice(Math.max(0, pos - 80), pos + 80) : slice.slice(0, 160);
      throw new Error(`model response is not JSON (${(e2 as Error).message.slice(0, 80)}): …${ctx}…`);
    }
  }
  if (typeof parsed.title !== "string" || !Array.isArray(parsed.blocks)) {
    throw new Error("model JSON missing title/blocks");
  }
  return parsed;
}

async function streamAnthropic(
  system: string,
  user: string,
  maxTokens = MAX_TOKENS,
  temperature = 0.7,
): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY not configured");

  // STREAMING is load-bearing here, not an optimization: a 1,500–2,800-word
  // Bulgarian article generates for 2–4 minutes, and a non-streaming request
  // sits byte-silent the whole time — idle timeouts kill it around the 60s
  // mark. With SSE the connection carries traffic continuously.
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new Error(`anthropic HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let stopReason: string | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? ""; // keep the trailing partial line
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const ev = JSON.parse(payload) as {
          type: string;
          delta?: { type?: string; text?: string; stop_reason?: string };
          error?: { message?: string };
        };
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          text += ev.delta.text ?? "";
        } else if (ev.type === "message_delta" && ev.delta?.stop_reason) {
          stopReason = ev.delta.stop_reason;
        } else if (ev.type === "error") {
          throw new Error(`anthropic stream error: ${ev.error?.message ?? "unknown"}`);
        }
      } catch (e) {
        if ((e as Error).message.startsWith("anthropic stream error")) throw e;
        // partial/non-JSON SSE line — ignore
      }
    }
  }
  if (stopReason === "max_tokens") {
    // Truncated mid-JSON — retrying at the same cap would truncate again.
    throw new TruncatedError(`отговорът надхвърли ${maxTokens} токена — съкрати брифа/типа`);
  }
  return text;
}

async function callClaude(system: string, user: string): Promise<BlogDoc> {
  return extractJson(await streamAnthropic(system, user));
}

// ---------------------------------------------------------------------------
// 3. Rendering — exact styling of the approved samples (docs/blog/)
// ---------------------------------------------------------------------------
function esc(s: string): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Catalog names often repeat the type („Пенливо вино Le Contesse…“) — the
 *  card already shows the category label, so strip the leading prefix. */
function displayName(name: string): string {
  const stripped = name.replace(
    /^(пенливо вино|червено вино|бяло вино|розе вино|десертно вино|уиски|джин|ром|водка|текила|коняк|бренди|ликьор|вино|шампанско|просеко|ракия|бърбън|мастика|узо|порто|шери)\s+/i,
    "",
  );
  return stripped.trim() || name;
}

function productCard(p: ShortlistProduct, bestFor: string, rank: number): string {
  const bgn = (p.priceEur * BGN_PER_EUR).toFixed(2);
  const name = displayName(p.name);
  // Rank badge tucked onto the photo's corner so it reads as "pick #N", not a
  // number floating in empty space. Catalog photos are white-background, so the
  // bottle floats cleanly on the white card (no grey tile needed).
  const badge = `<span style="position:absolute;top:-6px;left:-6px;width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;background:${INK};color:${BRASS};font-family:${SERIF};font-size:15px;font-weight:700;border-radius:50%;box-shadow:0 2px 7px rgba(0,0,0,0.18);">${rank}</span>`;
  const tag = bestFor
    ? `<span style="display:inline-block;background:#faf4e8;color:${BRASS_DK};border:1px solid #ecdcbf;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:5px 11px;border-radius:999px;flex:0 1 auto;max-width:100%;">&#9733;&nbsp;${esc(bestFor)}</span>`
    : "";
  return `  <div style="max-width:580px;margin:24px auto;border:1px solid #ededed;border-radius:16px;background:#ffffff;box-shadow:0 8px 26px rgba(20,20,30,0.07);">
    <div style="display:flex;gap:22px;align-items:center;padding:22px 26px;">
      <div style="position:relative;flex:0 0 132px;width:132px;">
        ${badge}
        <img src="${esc(p.image)}" alt="${esc(name)}" style="width:132px;height:auto;display:block;border-radius:6px;">
      </div>
      <div style="flex:1;min-width:0;">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 10px;margin-bottom:9px;">
          <span style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:${MUTED};white-space:nowrap;flex:0 0 auto;">${esc(p.category)}</span>
          ${tag}
        </div>
        <div style="font-family:${SERIF};font-size:22px;font-weight:700;line-height:1.22;color:#1a1a1a;margin-bottom:11px;">${esc(name)}</div>
        <div style="margin-bottom:16px;font-variant-numeric:tabular-nums;">
          <span style="font-size:21px;font-weight:700;color:#1a1a1a;">${p.priceEur.toFixed(2)}&nbsp;&euro;</span>
          <span style="font-size:13px;color:${MUTED};margin-left:9px;">${bgn} лв</span>
        </div>
        <a href="${esc(p.url)}" style="display:inline-block;background:${CTA};color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;letter-spacing:.03em;padding:13px 30px;border-radius:9px;">Купи сега&nbsp;&rarr;</a>
      </div>
    </div>
  </div>`;
}

function recipeCard(name: string, ingredients: string, glass: string, steps: string[]): string {
  const ing = ingredients.split(/[;,]\s*/).map((s) => s.trim()).filter(Boolean);
  const ingRows = ing
    .map(
      (i) =>
        `        <tr><td style="vertical-align:top;color:${BRASS};font-size:13px;padding:0 10px 10px 0;line-height:1.5;">&#9670;</td><td style="vertical-align:top;color:#e9e1d2;font-size:15px;padding:0 0 10px;line-height:1.5;">${esc(i)}</td></tr>`,
    )
    .join("\n");
  const stepRows = steps
    .map(
      (s, i) =>
        `        <tr>
          <td style="vertical-align:top;padding:0 14px 16px 0;"><span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;background:${BRASS};color:${INK};font-family:${SERIF};font-weight:700;font-size:14px;border-radius:50%;">${i + 1}</span></td>
          <td style="vertical-align:top;color:#e9e1d2;font-size:15px;line-height:1.6;padding:2px 0 16px;">${esc(s)}</td>
        </tr>`,
    )
    .join("\n");
  // A discreet single-colour line-icon (currentColor) replaces the 🥃 emoji.
  // If CloudCart ever strips the inline SVG, the glass label still reads fine.
  const glassIcon =
    `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex:0 0 auto;"><path d="M6 4h12l-1.2 5.5a4 4 0 0 1-3.9 3.2h-1.8a4 4 0 0 1-3.9-3.2L6 4Z"/><path d="M12 12.7V19"/><path d="M8.5 19h7"/></svg>`;
  const glassTag = glass
    ? `<span style="display:inline-flex;align-items:center;gap:7px;border:1px solid #3a3d46;color:#b7ad99;font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding:6px 13px;border-radius:999px;white-space:nowrap;">${glassIcon}${esc(glass)}</span>`
    : "";
  return `  <div style="background:${INK};border-radius:18px;padding:32px 34px;margin:32px 0;box-shadow:0 16px 44px rgba(0,0,0,0.20);">
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-bottom:20px;">
      <tr>
        <td style="vertical-align:middle;">
          <div style="font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:${BRASS};margin-bottom:7px;">Рецепта</div>
          <div style="font-family:${SERIF};font-size:28px;font-weight:700;color:${CREAM};line-height:1.12;">${esc(name || "Коктейл")}</div>
        </td>
        <td style="vertical-align:middle;text-align:right;">${glassTag}</td>
      </tr>
    </table>
    <div style="height:2px;background:linear-gradient(90deg,${BRASS},rgba(202,164,94,0));margin-bottom:22px;border-radius:2px;"></div>
    <div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#b7ad99;margin-bottom:14px;">Съставки</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:24px;">
${ingRows}
    </table>
    <div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#b7ad99;margin-bottom:14px;">Метод</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;">
${stepRows}
    </table>
  </div>`;
}

function h2(t: string, id?: string): string {
  const idAttr = id ? ` id="${id}"` : "";
  return `  <h2${idAttr} style="font-family:${SERIF};font-size:27px;font-weight:700;color:#1a1a1a;line-height:1.22;margin:42px 0 14px;">${esc(t)}</h2>`;
}

/** Stable anchor id for a heading (transliterated, prefixed so it's not numeric). */
function headingId(text: string): string {
  return "s-" + slugify(text);
}

/** Jump-linked table of contents (VinePair/Liquor.com pattern). */
function tableOfContents(items: Array<{ id: string; text: string }>): string {
  const rows = items
    .map(
      (h, i) =>
        `      <tr>
        <td style="vertical-align:top;color:${BRASS_DK};font-family:${SERIF};font-weight:700;font-size:14px;padding:0 12px 9px 0;">${String(i + 1).padStart(2, "0")}</td>
        <td style="vertical-align:top;padding:0 0 9px;"><a href="#${h.id}" style="color:#2a2a2a;text-decoration:none;font-size:15px;">${esc(h.text)}</a></td>
      </tr>`,
    )
    .join("\n");
  return `  <nav style="background:${PAPER};border:1px solid #efece4;border-radius:14px;padding:22px 26px;margin:28px 0;">
    <div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${MUTED};margin-bottom:14px;">Съдържание</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
${rows}
    </table>
  </nav>`;
}

/** "Why trust us" methodology block — the E-E-A-T signal the big sites all run. */
function trustBlock(): string {
  return `  <div style="background:${PAPER};border:1px solid #efece4;border-left:3px solid ${ACCENT};border-radius:0 14px 14px 0;padding:22px 26px;margin:36px 0;">
    <div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${BRASS_DK};margin-bottom:9px;">Защо да ни вярвате</div>
    <p style="margin:0;font-size:15px;color:#444444;line-height:1.65;">DrinkBring е онлайн магазин за премиум алкохол, вино и шоколад. Препоръчваме само бутилки, които реално държим в наличност и доставяме, с актуални цени от нашия каталог. Без партньорски връзки към чужди магазини.</p>
  </div>`;
}

/** Small-print source note the client asked for under every article (2026-07-13):
 *  images are the producers', descriptions are compiled from official/public
 *  product info. Worded honestly — our copy is written FROM that info, not quoted. */
function sourceNote(): string {
  return `  <p style="margin:30px 0 0;padding-top:16px;border-top:1px solid ${BORDER};font-size:12px;line-height:1.6;color:${MUTED};">Изображенията са на съответните производители. Описанията и информацията за продуктите са изготвени по официална и публична информация от производителя.</p>`;
}

// --- prose styling ---------------------------------------------------------
// The model emits semantic HTML (<p>, <blockquote>, <ul>, <strong>...) with no
// styling, which renders as flat grey walls of text. CloudCart strips <style>,
// so we inject inline styles per element to give the prose magazine rhythm:
// airy paragraphs, real pull-quotes, styled lists, accented bold and links.

/** Add a style attr to <tag> occurrences that don't already carry one. */
function styleTag(html: string, tag: string, style: string): string {
  const re = new RegExp(`<${tag}(\\s[^>]*)?>`, "gi");
  return html.replace(re, (m, attrs) => {
    const a = attrs ?? "";
    if (/\sstyle\s*=/i.test(a)) return m;
    return `<${tag}${a} style="${style}">`;
  });
}

/** Style a block of model prose so it reads as an edited article, not a wall. */
function styleProse(html: string): string {
  let h = html;
  h = styleTag(h, "p", "margin:0 0 18px;font-size:17px;line-height:1.75;color:#2b2b2b;");
  h = styleTag(h, "h3", `font-family:${SERIF};font-size:21px;font-weight:700;color:#1a1a1a;margin:32px 0 10px;`);
  h = styleTag(h, "blockquote", `margin:30px 0;padding:4px 0 4px 26px;border-left:3px solid ${ACCENT};font-family:${SERIF};font-size:23px;line-height:1.45;font-style:italic;color:#1a1a1a;`);
  h = styleTag(h, "ul", "margin:0 0 20px;padding-left:22px;");
  h = styleTag(h, "ol", "margin:0 0 20px;padding-left:22px;");
  h = styleTag(h, "li", "margin:0 0 10px;line-height:1.7;color:#2b2b2b;");
  h = styleTag(h, "strong", `font-weight:700;color:${EMPH};`);
  h = styleTag(h, "b", `font-weight:700;color:${EMPH};`);
  h = styleTag(h, "a", `color:${ACCENT};text-decoration:underline;`);
  return h;
}

/** Turn the first paragraph into an editorial lead with a drop cap. */
function styleIntro(html: string): string {
  return html.replace(/<p>([\s\S]*?)<\/p>/, (_m, inner: string) => {
    const dc = inner.replace(
      /^(\s*)([^\s<])/,
      (_mm: string, sp: string, ch: string) =>
        `${sp}<span style="float:left;font-family:${SERIF};font-size:60px;line-height:0.78;font-weight:700;color:${ACCENT};margin:8px 12px 0 0;">${ch}</span>`,
    );
    return `<p style="margin:0 0 22px;font-size:21px;line-height:1.6;color:#1a1a1a;">${dc}</p>`;
  });
}

// --- JSON-LD (BlogPosting + BreadcrumbList + FAQPage) ----------------------
// The GMB-grade SEO lever CloudCart doesn't expose natively — injected into
// the article body, which CloudCart passes through as raw HTML.
function prune(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length)),
  );
}

function buildJsonLd(
  doc: BlogDoc,
  opts: { heroUrl: string | null; cluster: string | null; author: string; pubDate: string },
): string {
  const slug = doc.slug ?? "";
  const url = `${SITE_URL}/article/${slug}`;
  const posting = prune({
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: doc.meta_title || doc.title,
    description: doc.meta_description || "",
    image: opts.heroUrl,
    inLanguage: "bg-BG",
    datePublished: opts.pubDate,
    dateModified: opts.pubDate,
    author:
      opts.author && opts.author !== "DrinkBring"
        ? { "@type": "Person", name: opts.author }
        : { "@type": "Organization", name: "DrinkBring" },
    publisher: {
      "@type": "Organization",
      name: "DrinkBring",
      logo: { "@type": "ImageObject", url: `${SITE_URL}/favicon.ico` },
    },
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    keywords: doc.tags?.length ? doc.tags.join(", ") : null,
  });

  const crumbs: Array<[string, string]> = [
    ["Начало", `${SITE_URL}/`],
    ["Блог", `${SITE_URL}/blog`],
  ];
  if (opts.cluster) crumbs.push([opts.cluster, `${SITE_URL}/blog/category/${opts.cluster}`]);
  crumbs.push([doc.title, url]);
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, item], i) => ({
      "@type": "ListItem",
      position: i + 1,
      name,
      item,
    })),
  };

  const graphs: unknown[] = [posting, breadcrumb];
  const faq = (doc.faq ?? []).filter((qa) => qa.q && qa.a);
  if (faq.length >= 2) {
    graphs.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((qa) => ({
        "@type": "Question",
        name: qa.q,
        acceptedAnswer: { "@type": "Answer", text: qa.a },
      })),
    });
  }
  // Recipe schema for any cocktail recipe blocks — eligible for Google recipe
  // rich results (ingredients + steps + image). Stars need real ratings
  // (aggregateRating), which we add once a rating widget actually collects them.
  for (const b of doc.blocks ?? []) {
    if (b.type !== "recipe") continue;
    const ingredients = (b.ingredients ?? "")
      .split(/[;,\n]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const steps = (b.steps ?? []).filter(Boolean);
    if (!ingredients.length && !steps.length) continue;
    graphs.push(
      prune({
        "@context": "https://schema.org",
        "@type": "Recipe",
        name: b.name || doc.title,
        description: b.name ? `Рецепта за ${b.name} от DrinkBring.` : null,
        image: opts.heroUrl,
        author:
          opts.author && opts.author !== "DrinkBring"
            ? { "@type": "Person", name: opts.author }
            : { "@type": "Organization", name: "DrinkBring" },
        datePublished: opts.pubDate,
        recipeCategory: "Коктейл",
        recipeIngredient: ingredients.length ? ingredients : null,
        recipeInstructions: steps.length
          ? steps.map((s) => ({ "@type": "HowToStep", text: s }))
          : null,
      }),
    );
  }

  const payload = { "@context": "https://schema.org", "@graph": graphs };
  return `  <script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n  </script>`;
}

export function wordCount(fragment: string): number {
  const t = fragment.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ");
  return t.split(/\s+/).filter(Boolean).length;
}

export type RenderResult = { html: string; warnings: string[]; words: number; productsUsed: number };

/**
 * Strip emoji + em dashes from every human-readable field of a model doc, in
 * place, before it is rendered or saved. The code-added template (HTML entities,
 * &rarr;, inline styles) never passes through this, so the premium monochrome
 * design accents survive; only the model's own prose / title / meta are cleaned.
 * Runs at the top of renderArticle, so generate, regenerate, re-render AND
 * restyle all emit sanitised copy without each caller remembering to.
 */
function sanitizeDocInPlace(doc: BlogDoc): void {
  const s = (v: string | undefined): string | undefined =>
    typeof v === "string" ? sanitizeCopy(v) : v;
  doc.title = sanitizeCopy(doc.title);
  doc.meta_title = s(doc.meta_title);
  doc.meta_description = s(doc.meta_description);
  doc.intro_html = s(doc.intro_html);
  doc.snippet_answer = s(doc.snippet_answer);
  doc.closing_html = s(doc.closing_html);
  for (const b of doc.blocks ?? []) {
    if (b.type === "section") {
      b.heading = s(b.heading);
      b.html = s(b.html);
    } else if (b.type === "product") {
      b.best_for = s(b.best_for);
      b.intro_html = s(b.intro_html);
    } else if (b.type === "recipe") {
      b.name = s(b.name);
      b.ingredients = s(b.ingredients);
      b.glass = s(b.glass);
      if (Array.isArray(b.steps)) b.steps = b.steps.map((x) => sanitizeCopy(x));
    }
  }
  for (const qa of doc.faq ?? []) {
    qa.q = sanitizeCopy(qa.q ?? "");
    qa.a = sanitizeCopy(qa.a ?? "");
  }
}

export function renderArticle(
  doc: BlogDoc,
  productsById: Map<number, ShortlistProduct>,
  opts: { heroUrl?: string | null; cluster?: string | null; author?: string; postType?: string; pubDate?: string } = {},
): RenderResult {
  sanitizeDocInPlace(doc);
  const warnings: string[] = [];
  const heroUrl = opts.heroUrl ?? null;
  const author = opts.author ?? "DrinkBring";
  const parts: string[] = [
    FONT_LINKS,
    `<div style="max-width:720px;margin:0 auto;color:${TEXT};font-size:17px;line-height:1.7;">`,
    "",
  ];
  if (heroUrl) {
    parts.push(
      `  <img src="${esc(heroUrl)}" alt="${esc(doc.title)}" style="width:100%;height:auto;display:block;border-radius:10px;margin:0 0 20px;">`,
    );
  }
  parts.push("  " + styleProse(styleIntro((doc.intro_html ?? "").trim())));
  if (doc.snippet_answer) {
    parts.push(
      `  <p style="background:${LIGHT_BG};border-left:3px solid ${ACCENT};padding:14px 18px;border-radius:0 8px 8px 0;">${esc(doc.snippet_answer)}</p>`,
    );
  }

  // Jump-linked table of contents from the section headings (+ FAQ).
  const tocItems = (doc.blocks ?? [])
    .filter((b): b is Extract<DocBlock, { type: "section" }> => b.type === "section" && !!b.heading)
    .map((b) => ({ id: headingId(b.heading as string), text: b.heading as string }));
  if ((doc.faq ?? []).length > 0) {
    tocItems.push({ id: headingId("Често задавани въпроси"), text: "Често задавани въпроси" });
  }
  if (tocItems.length >= 3) parts.push("", tableOfContents(tocItems));

  let productsUsed = 0;
  for (const b of doc.blocks ?? []) {
    if (b.type === "section") {
      parts.push("");
      if (b.heading) parts.push(h2(b.heading, headingId(b.heading)));
      parts.push("  " + styleProse((b.html ?? "").trim()));
    } else if (b.type === "recipe") {
      parts.push(recipeCard(b.name ?? "", b.ingredients ?? "", b.glass ?? "", b.steps ?? []));
    } else if (b.type === "product") {
      const p = productsById.get(Number(b.id));
      if (!p) {
        warnings.push(`продукт ID ${b.id} не е в каталога — пропуснат (anti-hallucination guard)`);
        continue;
      }
      if (b.intro_html) parts.push("  " + styleProse(b.intro_html.trim()));
      parts.push(productCard(p, b.best_for ?? "", productsUsed + 1));
      productsUsed++;
    }
  }

  const faq = doc.faq ?? [];
  if (faq.length > 0) {
    parts.push("", h2("Често задавани въпроси", headingId("Често задавани въпроси")));
    for (const qa of faq) {
      parts.push(`  <h3 style="font-family:${SERIF};font-size:20px;font-weight:700;color:#1a1a1a;margin:26px 0 8px;">${esc(qa.q ?? "")}</h3>`);
      parts.push("  " + styleProse(`<p>${esc(qa.a ?? "")}</p>`));
    }
  }
  parts.push("", trustBlock());
  if (doc.closing_html) {
    parts.push(`\n  <hr style="border:none;border-top:1px solid ${BORDER};margin:36px 0;">`);
    parts.push("  " + styleProse(doc.closing_html.trim()));
  }
  parts.push("", sourceNote());
  parts.push("\n</div>");
  parts.push("");
  parts.push(
    buildJsonLd(doc, {
      heroUrl,
      cluster: opts.cluster ?? null,
      author,
      pubDate: opts.pubDate ?? new Date().toISOString().slice(0, 10),
    }),
  );
  const html = parts.join("\n");

  // --- review gate (the standard's checklist) -----------------------------
  const words = wordCount(html);
  const pt = POST_TYPES[(opts.postType ?? "") as keyof typeof POST_TYPES] ?? { min: 1200, max: 2800 };
  if (words < pt.min) warnings.push(`под минимума: ${words} думи (целево ≥${pt.min})`);
  if (productsUsed < 2) warnings.push(`само ${productsUsed} продукта (стандартът иска 2–3)`);
  if (faq.length < 3) warnings.push(`само ${faq.length} FAQ въпроса (стандартът иска 3–5)`);
  const low = html.toLowerCase();
  for (const bad of BANNED_PHRASES) {
    if (low.includes(bad)) warnings.push(`забранена фраза: „${bad}“`);
  }
  if (html.includes("[ДАННИ:")) {
    warnings.push("остана [ДАННИ: …] placeholder — попълни с реално число преди публикуване");
  }
  const mt = doc.meta_title ?? "";
  if (mt.length > 60) warnings.push(`SEO заглавието е ${mt.length} знака (макс 60)`);
  const md = doc.meta_description ?? "";
  if (md && (md.length < 120 || md.length > 160)) {
    warnings.push(`SEO описанието е ${md.length} знака (целево 120–160)`);
  }
  return { html, warnings, words, productsUsed };
}

// ---------------------------------------------------------------------------
// 4. The pipeline
// ---------------------------------------------------------------------------
async function uniqueSlug(base: string): Promise<string> {
  const sb = getSupabaseAdminClient();
  if (!sb) return base;
  const { data } = await sb.from("blog_posts").select("slug").like("slug", `${base}%`);
  const taken = new Set(((data ?? []) as Array<{ slug: string }>).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 50; i++) {
    if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  }
  return `${base}-${Date.now()}`;
}

function sofiaMonth(): number {
  return Number(
    new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" }).slice(5, 7),
  );
}

export async function generateBlogPost(brief: BlogBrief): Promise<GenerateResult> {
  const empty = { id: null, warnings: [], wordCount: 0, productsUsed: 0 };
  try {
    const month = brief.month ?? sofiaMonth();
    const season = seasonFor(month);
    const groups = brief.typesFilter?.length ? brief.typesFilter : season.types;
    const cands = await shortlist(groups);
    if (cands.length < 2) {
      return { ok: false, ...empty, error: `твърде малко кандидат-продукти за: ${groups.join(", ")}` };
    }

    const system = buildSystemPrompt(brief.type, { cigar: isCigarBrief(brief) });
    const user = buildUserBrief(brief, season, cands);

    let doc: BlogDoc;
    try {
      doc = await callClaude(system, user);
    } catch (e) {
      if (e instanceof TruncatedError) throw e; // retrying won't help
      // one retry — long Bulgarian JSON occasionally arrives malformed
      console.warn("blog generate: first attempt failed, retrying:", (e as Error).message);
      doc = await callClaude(system, user);
    }

    const slug = await uniqueSlug(slugify(doc.slug || doc.title));
    doc.slug = slug;

    const byId = new Map(cands.map((p) => [p.id, p]));
    const { html, warnings, words, productsUsed } = renderArticle(doc, byId, {
      cluster: brief.cluster ?? null,
      author: brief.author ?? "DrinkBring",
      postType: brief.type,
    });

    const sb = getSupabaseAdminClient();
    if (!sb) return { ok: false, ...empty, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };
    const { data, error } = await sb
      .from("blog_posts")
      .insert({
        slug,
        title: doc.title,
        keyword: brief.keyword,
        post_type: brief.type,
        cluster: brief.cluster ?? null,
        category: doc.category ?? null,
        tags: doc.tags ?? [],
        author: brief.author ?? "DrinkBring",
        meta_title: doc.meta_title ?? null,
        meta_description: doc.meta_description ?? null,
        excerpt: doc.meta_description ?? null,
        doc,
        body_html: html,
        status: "draft",
        warnings,
        word_count: words,
        brief: { ...brief, month, season: season.key, candidates: cands.map((c) => c.id) },
        model: MODEL,
      } as never)
      .select("id")
      .single();
    if (error) return { ok: false, ...empty, error: `insert failed: ${error.message}` };

    return {
      ok: true,
      id: (data as { id: number }).id,
      slug,
      title: doc.title,
      warnings,
      wordCount: words,
      productsUsed,
    };
  } catch (e) {
    return { ok: false, ...empty, error: (e as Error).message };
  }
}

/**
 * Re-render an existing post's body (hero arrived / products refreshed).
 * Product cards are rebuilt from the CURRENT products table — prices stay
 * honest even if the catalog moved since generation.
 */
export async function rerenderPost(
  postId: number,
  opts: { heroUrl?: string | null; pushLive?: boolean } = {},
): Promise<{ ok: boolean; warnings?: string[]; error?: string; ccPatched?: boolean }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };

  const { data, error } = await sb
    .from("blog_posts")
    .select(
      "id, doc, cluster, author, post_type, cover_image_url, created_at, status, title, meta_title, meta_description, cloudcart_post_id",
    )
    .eq("id", postId)
    .maybeSingle();
  if (error || !data) return { ok: false, error: error?.message ?? "post not found" };
  const row = data as {
    id: number;
    doc: BlogDoc;
    cluster: string | null;
    author: string;
    post_type: string;
    cover_image_url: string | null;
    created_at: string;
    status: string;
    title: string;
    meta_title: string | null;
    meta_description: string | null;
    cloudcart_post_id: number | null;
  };

  const doc = row.doc;
  const ids = (doc.blocks ?? [])
    .filter((b): b is Extract<DocBlock, { type: "product" }> => b.type === "product")
    .map((b) => Number(b.id));

  let productsById = new Map<number, ShortlistProduct>();
  if (ids.length > 0) {
    const { data: prows } = await sb
      .from("products")
      .select("id, name, category, price, image, url")
      .in("id", ids);
    type Row = { id: number; name: string | null; category: string | null; price: number; image: string | null; url: string | null };
    productsById = new Map(
      ((prows ?? []) as Row[])
        .filter((r) => r.name && r.url && r.image)
        .map((r) => [
          r.id,
          {
            id: r.id,
            name: r.name as string,
            category: r.category ?? "",
            priceEur: Number(r.price),
            image: r.image as string,
            url: r.url as string,
          },
        ]),
    );
  }

  const heroUrl = opts.heroUrl !== undefined ? opts.heroUrl : row.cover_image_url;
  const { html, warnings, words } = renderArticle(doc, productsById, {
    heroUrl,
    cluster: row.cluster,
    author: row.author,
    postType: row.post_type,
    pubDate: String(row.created_at).slice(0, 10),
  });

  const { error: updErr } = await sb
    .from("blog_posts")
    .update({
      body_html: html,
      warnings,
      word_count: words,
      ...(opts.heroUrl !== undefined ? { cover_image_url: opts.heroUrl } : {}),
    } as never)
    .eq("id", postId);
  if (updErr) return { ok: false, error: updErr.message };

  // Opt-in: push the re-rendered body onto the live CloudCart post (same URL).
  // Used to roll a pure-template change (e.g. the source-note footer) onto the
  // already-published articles without re-running the AI. Gated on live mode.
  let ccPatched = false;
  if (
    opts.pushLive &&
    row.status === "published" &&
    row.cloudcart_post_id != null &&
    (await isLiveMode())
  ) {
    const res = await updateBlogPost(row.cloudcart_post_id, {
      name: row.doc.title,
      seo_title: row.meta_title ?? row.doc.title,
      seo_description: row.meta_description ?? "",
      content: html,
    });
    ccPatched = res.status >= 200 && res.status < 300;
    if (!ccPatched) {
      return { ok: false, warnings, error: `тук е обновено, но CloudCart PATCH отговори ${res.status}` };
    }
  }
  return { ok: true, warnings, ccPatched };
}

/**
 * Regenerate an EXISTING draft from an edited brief — the „Регенерирай" action
 * in the edit modal. Same pipeline as generateBlogPost, but it UPDATES the row
 * in place (stable id + slug) instead of inserting a new post, and clears the
 * cover so the (now stale-titled) old image doesn't linger — the caller chains
 * the image step to repaint it. Published posts are refused (their URL is live).
 */
export async function regenerateBlogPost(
  postId: number,
  brief: BlogBrief,
): Promise<GenerateResult> {
  const empty = { id: postId, warnings: [], wordCount: 0, productsUsed: 0 };
  try {
    const sb = getSupabaseAdminClient();
    if (!sb) return { ok: false, ...empty, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };

    const { data: row, error: readErr } = await sb
      .from("blog_posts")
      .select("id, slug, status, brief, created_at")
      .eq("id", postId)
      .maybeSingle();
    if (readErr || !row) {
      return { ok: false, ...empty, error: readErr?.message ?? "статията не е намерена" };
    }
    const r = row as {
      slug: string;
      status: string;
      brief: Partial<BlogBrief> | null;
      created_at: string;
    };
    if (r.status === "published") {
      return { ok: false, ...empty, error: "публикувана статия не може да се регенерира" };
    }

    const stored = r.brief ?? {};
    const month = brief.month ?? stored.month ?? sofiaMonth();
    const season = seasonFor(month);
    const groups = brief.typesFilter?.length ? brief.typesFilter : season.types;
    const cands = await shortlist(groups);
    if (cands.length < 2) {
      return { ok: false, ...empty, error: `твърде малко кандидат-продукти за: ${groups.join(", ")}` };
    }

    const system = buildSystemPrompt(brief.type, { cigar: isCigarBrief(brief) });
    const user = buildUserBrief(brief, season, cands);
    let doc: BlogDoc;
    try {
      doc = await callClaude(system, user);
    } catch (e) {
      if (e instanceof TruncatedError) throw e;
      console.warn("blog regenerate: first attempt failed, retrying:", (e as Error).message);
      doc = await callClaude(system, user);
    }

    // Keep the existing slug — the post's identity/URL stays stable.
    doc.slug = r.slug;
    const byId = new Map(cands.map((p) => [p.id, p]));
    const { html, warnings, words, productsUsed } = renderArticle(doc, byId, {
      cluster: brief.cluster ?? null,
      author: brief.author ?? "DrinkBring",
      postType: brief.type,
      pubDate: String(r.created_at).slice(0, 10),
    });

    const { error: updErr } = await sb
      .from("blog_posts")
      .update({
        title: doc.title,
        keyword: brief.keyword,
        post_type: brief.type,
        cluster: brief.cluster ?? null,
        category: doc.category ?? null,
        tags: doc.tags ?? [],
        meta_title: doc.meta_title ?? null,
        meta_description: doc.meta_description ?? null,
        excerpt: doc.meta_description ?? null,
        doc,
        body_html: html,
        warnings,
        word_count: words,
        cover_image_url: null,
        brief: { ...stored, ...brief, month, season: season.key, candidates: cands.map((c) => c.id) },
        model: MODEL,
      } as never)
      .eq("id", postId);
    if (updErr) return { ok: false, ...empty, error: `update failed: ${updErr.message}` };

    return {
      ok: true,
      id: postId,
      slug: r.slug,
      title: doc.title,
      warnings,
      wordCount: words,
      productsUsed,
    };
  } catch (e) {
    return { ok: false, ...empty, error: (e as Error).message };
  }
}

// ---------------------------------------------------------------------------
// 5. Restyle — rewrite an existing post's prose into the new voice IN PLACE
// ---------------------------------------------------------------------------
/**
 * A one-shot voice rewrite for posts that were written under the old
 * (conversational) standard. Unlike regenerate, this does NOT re-pick products
 * or restructure: it feeds the stored doc's READING prose to the model, gets it
 * back rewritten in the sommelier voice (with key terms bolded → orange), and
 * splices those strings back into the SAME structure. Product picks, headings,
 * SEO title/meta and the slug are all preserved; sanitizeDocInPlace (in
 * renderArticle) still strips em dashes + emoji from every field regardless.
 *
 * For a post that is already live, the rewritten body is PATCHed onto its
 * existing CloudCart post (same url_handle, so the URL and its SEO stay put) —
 * gated on live mode, exactly like a normal publish.
 */
type Fragment = { key: string; text: string };

/** The reading prose we rewrite. Deliberately NOT title/meta/headings/products
 *  /recipe measures — those carry SEO or exact values and only need the
 *  deterministic dash+emoji clean, which renderArticle already applies. */
function collectFragments(doc: BlogDoc): Fragment[] {
  const f: Fragment[] = [];
  const push = (key: string, text: string | undefined) => {
    if (typeof text === "string" && text.trim()) f.push({ key, text });
  };
  push("intro_html", doc.intro_html);
  push("snippet_answer", doc.snippet_answer);
  (doc.blocks ?? []).forEach((b, i) => {
    if (b.type === "section") push(`blocks.${i}.html`, b.html);
    else if (b.type === "product") push(`blocks.${i}.intro_html`, b.intro_html);
  });
  (doc.faq ?? []).forEach((qa, i) => push(`faq.${i}.a`, qa.a));
  push("closing_html", doc.closing_html);
  return f;
}

/** Write a rewritten fragment back to its slot; silently ignores keys whose
 *  slot no longer exists (defensive — the structure came from us, not the model). */
function setFragment(doc: BlogDoc, key: string, val: string): void {
  const parts = key.split(".");
  if (parts.length === 1) {
    (doc as unknown as Record<string, unknown>)[parts[0]] = val;
    return;
  }
  if (parts[0] === "blocks") {
    const blk = doc.blocks?.[Number(parts[1])] as Record<string, unknown> | undefined;
    if (blk) blk[parts[2]] = val;
    return;
  }
  if (parts[0] === "faq") {
    const qa = doc.faq?.[Number(parts[1])] as Record<string, unknown> | undefined;
    if (qa) qa[parts[2]] = val;
  }
}

/** Marker line that separates fragments, both ways. HTML values ride between the
 *  markers verbatim — no JSON escaping of quotes/newlines/tags, which is exactly
 *  what made a JSON map brittle for HTML-heavy prose. */
const FRAG_RE = /@@FRAG:([^\n@]+?)@@[^\S\n]*\r?\n/g;

/** Split a marker-delimited model reply into { key: rewritten text }. Throws if
 *  no markers were found, so the caller's retry can fire on a garbage reply. */
function parseFragments(text: string): Record<string, string> {
  const marks = [...text.matchAll(FRAG_RE)];
  if (marks.length === 0) {
    throw new Error(`restyle: no fragment markers in model output: ${text.slice(0, 160)}`);
  }
  const out: Record<string, string> = {};
  for (let i = 0; i < marks.length; i++) {
    const key = marks[i][1].trim();
    const contentStart = (marks[i].index ?? 0) + marks[i][0].length;
    const contentEnd = i + 1 < marks.length ? (marks[i + 1].index ?? text.length) : text.length;
    out[key] = text.slice(contentStart, contentEnd).trim();
  }
  return out;
}

const RESTYLE_SYSTEM = `Ти си SEO редактор и професионален сомелиер от световна класа за блога на DrinkBring.com. Получаваш фрагменти текст от вече написана статия и ги пренаписваш в новия стил, БЕЗ да променяш структурата.

${SOMMELIER_VOICE_BG}
${COPY_BANS_BG}
${EMPHASIS_RULE_BG}

ПРАВИЛА:
- Запази HTML таговете във всеки фрагмент (<p>, <ul>, <li>, <strong>, <blockquote>…). Пренаписваш само човешкия текст между таговете и може да добавиш <strong> около ключови термини.
- Пренапиши всеки фрагмент поотделно, но със съзнание за целостта на статията. Не сливай, не изтривай и не добавяй фрагменти.
- Запази смисъла и фактите. Не измисляй нови факти, цени, награди или числа. Запази приблизителната дължина.

ФОРМАТ: всеки фрагмент идва предшестван от маркер на отделен ред във вида @@FRAG:КЛЮЧ@@. Върни СЪЩИТЕ маркери, в същия ред, като след всеки маркер сложиш пренаписания текст на новия ред. Запази ключовете точно. Без JSON, без markdown ограждане, без обяснения, без друг текст извън фрагментите.`;

function buildRestyleUser(fragments: Fragment[]): string {
  const body = fragments.map((f) => `@@FRAG:${f.key}@@\n${f.text}`).join("\n\n");
  return `Пренапиши текста след всеки маркер в новия стил и върни същите маркери с пренаписаното съдържание.\n\n${body}`;
}

export type RestyleResult = GenerateResult & { published?: boolean; ccPatched?: boolean };

export async function restyleBlogPost(postId: number): Promise<RestyleResult> {
  const empty = { id: postId, warnings: [] as string[], wordCount: 0, productsUsed: 0 };
  try {
    const sb = getSupabaseAdminClient();
    if (!sb) return { ok: false, ...empty, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };

    const { data, error } = await sb
      .from("blog_posts")
      .select("id, slug, status, doc, cluster, author, post_type, created_at, cover_image_url, cloudcart_post_id")
      .eq("id", postId)
      .maybeSingle();
    if (error || !data) return { ok: false, ...empty, error: error?.message ?? "статията не е намерена" };
    const row = data as {
      id: number;
      slug: string;
      status: string;
      doc: BlogDoc | null;
      cluster: string | null;
      author: string;
      post_type: string;
      created_at: string;
      cover_image_url: string | null;
      cloudcart_post_id: number | null;
    };
    if (!row.doc || !Array.isArray(row.doc.blocks)) {
      return { ok: false, ...empty, error: "статията няма структуриран doc за пренаписване" };
    }

    // 1. Rewrite the reading prose (deep-clone so a failure leaves the row intact).
    const doc = JSON.parse(JSON.stringify(row.doc)) as BlogDoc;
    const fragments = collectFragments(doc);
    if (fragments.length === 0) {
      return { ok: false, ...empty, error: "няма проза за пренаписване" };
    }
    // Lower temperature keeps the rewrite faithful; one retry in case the model
    // omits the fragment markers on a bad run.
    const restyleUser = buildRestyleUser(fragments);
    let map: Record<string, string>;
    try {
      map = parseFragments(await streamAnthropic(RESTYLE_SYSTEM, restyleUser, MAX_TOKENS, 0.4));
    } catch (e) {
      if (e instanceof TruncatedError) throw e;
      console.warn("blog restyle: first attempt failed, retrying:", (e as Error).message);
      map = parseFragments(await streamAnthropic(RESTYLE_SYSTEM, restyleUser, MAX_TOKENS, 0.4));
    }
    let rewritten = 0;
    for (const f of fragments) {
      const val = map[f.key];
      if (typeof val === "string" && val.trim()) {
        setFragment(doc, f.key, val);
        rewritten++;
      }
    }
    if (rewritten === 0) {
      return { ok: false, ...empty, error: "моделът не върна пренаписан текст" };
    }
    doc.slug = row.slug; // identity / URL stays stable

    // 2. Re-render from CURRENT catalog truth (product cards rebuilt fresh).
    const ids = (doc.blocks ?? [])
      .filter((b): b is Extract<DocBlock, { type: "product" }> => b.type === "product")
      .map((b) => Number(b.id));
    let productsById = new Map<number, ShortlistProduct>();
    if (ids.length > 0) {
      const { data: prows } = await sb
        .from("products")
        .select("id, name, category, price, image, url")
        .in("id", ids);
      type PRow = { id: number; name: string | null; category: string | null; price: number; image: string | null; url: string | null };
      productsById = new Map(
        ((prows ?? []) as PRow[])
          .filter((r) => r.name && r.url && r.image)
          .map((r) => [
            r.id,
            {
              id: r.id,
              name: r.name as string,
              category: r.category ?? "",
              priceEur: Number(r.price),
              image: r.image as string,
              url: r.url as string,
            },
          ]),
      );
    }

    const { html, warnings, words, productsUsed } = renderArticle(doc, productsById, {
      heroUrl: row.cover_image_url,
      cluster: row.cluster,
      author: row.author,
      postType: row.post_type,
      pubDate: String(row.created_at).slice(0, 10),
    });

    // 3. Persist the restyled body (doc already sanitised by renderArticle).
    const { error: updErr } = await sb
      .from("blog_posts")
      .update({
        title: doc.title,
        meta_title: doc.meta_title ?? null,
        meta_description: doc.meta_description ?? null,
        excerpt: doc.meta_description ?? null,
        doc,
        body_html: html,
        warnings,
        word_count: words,
      } as never)
      .eq("id", postId);
    if (updErr) return { ok: false, ...empty, error: `update failed: ${updErr.message}` };

    // 4. Already live? Push the rewrite onto the existing CloudCart post (PATCH,
    //    same url_handle) so the storefront reflects it. Gated on live mode.
    const published = row.status === "published" && row.cloudcart_post_id != null;
    let ccPatched = false;
    if (published && (await isLiveMode())) {
      const res = await updateBlogPost(row.cloudcart_post_id as number, {
        name: doc.title,
        seo_title: doc.meta_title ?? doc.title,
        seo_description: doc.meta_description ?? "",
        content: html,
      });
      ccPatched = res.status >= 200 && res.status < 300;
      if (!ccPatched) {
        return {
          ok: false,
          id: postId,
          slug: row.slug,
          title: doc.title,
          warnings,
          wordCount: words,
          productsUsed,
          published,
          ccPatched,
          error: `тук е обновено, но CloudCart PATCH отговори ${res.status}`,
        };
      }
    }

    return {
      ok: true,
      id: postId,
      slug: row.slug,
      title: doc.title,
      warnings,
      wordCount: words,
      productsUsed,
      published,
      ccPatched,
    };
  } catch (e) {
    return { ok: false, ...empty, error: (e as Error).message };
  }
}
