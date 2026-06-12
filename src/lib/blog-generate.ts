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
  seasonFor,
  slugify,
  type BlogBrief,
  type ShortlistProduct,
} from "@/lib/blog-standard";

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

  // Spread across price tiers (the pool is price-sorted) so the article can
  // offer budget + premium picks — same sampling as the Python original.
  if (pool.length <= SHORTLIST_SIZE) return pool;
  const step = pool.length / SHORTLIST_SIZE;
  return Array.from({ length: SHORTLIST_SIZE }, (_, i) => pool[Math.floor(i * step)]);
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

async function callClaude(system: string, user: string): Promise<BlogDoc> {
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
      max_tokens: MAX_TOKENS,
      temperature: 0.7,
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
    throw new TruncatedError(`отговорът надхвърли ${MAX_TOKENS} токена — съкрати брифа/типа`);
  }
  return extractJson(text);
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

function productCard(p: ShortlistProduct, bestFor: string): string {
  const bgn = (p.priceEur * BGN_PER_EUR).toFixed(2);
  const bf = bestFor
    ? `<div style="font-size:14px;color:${MUTED};margin-bottom:8px;">Най-добър за: ${esc(bestFor)}</div>`
    : "";
  return `  <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:540px;margin:20px 0;border:1px solid ${BORDER};border-radius:10px;background:#ffffff;border-collapse:separate;">
    <tr>
      <td style="width:130px;padding:16px;vertical-align:middle;">
        <img src="${esc(p.image)}" alt="${esc(p.name)}" style="width:130px;height:auto;display:block;border-radius:6px;">
      </td>
      <td style="padding:16px 20px 16px 4px;vertical-align:middle;">
        <div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:${ACCENT};margin-bottom:6px;">${esc(p.category)}</div>
        <div style="font-size:19px;font-weight:600;line-height:1.3;margin-bottom:8px;">${esc(displayName(p.name))}</div>
        ${bf}
        <div style="font-size:16px;margin-bottom:14px;">${p.priceEur.toFixed(2)} €&nbsp;&nbsp;/&nbsp;&nbsp;${bgn} лв</div>
        <a href="${esc(p.url)}" style="display:inline-block;background:${ACCENT};color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:.05em;padding:11px 26px;border-radius:6px;">Купи сега</a>
      </td>
    </tr>
  </table>`;
}

function recipeCard(name: string, ingredients: string, glass: string, steps: string[]): string {
  const li = steps.map((s) => `      <li style="margin-bottom:6px;">${esc(s)}</li>`).join("\n");
  return `  <div style="background:${LIGHT_BG};border:1px solid ${BORDER};border-radius:10px;padding:20px 24px;margin:20px 0;">
    <div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:${ACCENT};margin-bottom:10px;">Рецепта${name ? ` · ${esc(name)}` : ""}</div>
    <p style="margin:0 0 10px;"><strong>Съставки:</strong> ${esc(ingredients)}</p>
    <p style="margin:0 0 10px;"><strong>Чаша:</strong> ${esc(glass)}</p>
    <ol style="margin:0;padding-left:22px;">
${li}
    </ol>
  </div>`;
}

function h2(t: string): string {
  return `  <h2 style="font-size:25px;margin:36px 0 12px;">${esc(t)}</h2>`;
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
  const url = `${SITE_URL}/blog/${slug}`;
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
  const payload = { "@context": "https://schema.org", "@graph": graphs };
  return `  <script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n  </script>`;
}

export function wordCount(fragment: string): number {
  const t = fragment.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ");
  return t.split(/\s+/).filter(Boolean).length;
}

export type RenderResult = { html: string; warnings: string[]; words: number; productsUsed: number };

export function renderArticle(
  doc: BlogDoc,
  productsById: Map<number, ShortlistProduct>,
  opts: { heroUrl?: string | null; cluster?: string | null; author?: string; postType?: string; pubDate?: string } = {},
): RenderResult {
  const warnings: string[] = [];
  const heroUrl = opts.heroUrl ?? null;
  const author = opts.author ?? "DrinkBring";
  const parts: string[] = [
    `<div style="max-width:720px;margin:0 auto;color:${TEXT};font-size:17px;line-height:1.7;">`,
    "",
  ];
  if (heroUrl) {
    parts.push(
      `  <img src="${esc(heroUrl)}" alt="${esc(doc.title)}" style="width:100%;height:auto;display:block;border-radius:10px;margin:0 0 20px;">`,
    );
  }
  parts.push("  " + (doc.intro_html ?? "").trim());
  if (doc.snippet_answer) {
    parts.push(
      `  <p style="background:${LIGHT_BG};border-left:3px solid ${ACCENT};padding:14px 18px;border-radius:0 8px 8px 0;">${esc(doc.snippet_answer)}</p>`,
    );
  }

  let productsUsed = 0;
  for (const b of doc.blocks ?? []) {
    if (b.type === "section") {
      parts.push("");
      if (b.heading) parts.push(h2(b.heading));
      parts.push("  " + (b.html ?? "").trim());
    } else if (b.type === "recipe") {
      parts.push(recipeCard(b.name ?? "", b.ingredients ?? "", b.glass ?? "", b.steps ?? []));
    } else if (b.type === "product") {
      const p = productsById.get(Number(b.id));
      if (!p) {
        warnings.push(`продукт ID ${b.id} не е в каталога — пропуснат (anti-hallucination guard)`);
        continue;
      }
      if (b.intro_html) parts.push("  " + b.intro_html.trim());
      parts.push(productCard(p, b.best_for ?? ""));
      productsUsed++;
    }
  }

  const faq = doc.faq ?? [];
  if (faq.length > 0) {
    parts.push("", h2("Често задавани въпроси"));
    for (const qa of faq) {
      parts.push(`  <h3 style="font-size:19px;margin:24px 0 8px;">${esc(qa.q ?? "")}</h3>`);
      parts.push(`  <p>${esc(qa.a ?? "")}</p>`);
    }
  }
  if (doc.closing_html) {
    parts.push(`\n  <hr style="border:none;border-top:1px solid ${BORDER};margin:36px 0;">`);
    parts.push("  " + doc.closing_html.trim());
  }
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

    const system = buildSystemPrompt(brief.type);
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
  opts: { heroUrl?: string | null } = {},
): Promise<{ ok: boolean; warnings?: string[]; error?: string }> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { ok: false, error: "needs SUPABASE_SERVICE_ROLE_KEY configured" };

  const { data, error } = await sb
    .from("blog_posts")
    .select("id, doc, cluster, author, post_type, cover_image_url, created_at")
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
  return { ok: true, warnings };
}
