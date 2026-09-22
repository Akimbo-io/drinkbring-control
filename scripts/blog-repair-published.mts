/**
 * One-off repair of the six LIVE blog articles Frina reviewed (2026-09).
 *
 *   npx tsx scripts/blog-repair-published.mts            # dry run: report only
 *   npx tsx scripts/blog-repair-published.mts --commit   # write + sync to the shop
 *   npx tsx scripts/blog-repair-published.mts --restore .repair-backups/blog-3-<ts>.json
 *
 * Why patch the stored HTML instead of re-rendering from the doc: the live body
 * is the operator-edited truth (token fills land only in body_html), so the
 * repair edits the text in place and mirrors the same fixes into the doc, so a
 * later re-render cannot bring the old mistakes back.
 *
 * What it does to each published post:
 *   1. backs up body, doc, meta and the shop's current copy to .repair-backups/
 *   2. un-escapes inline bold/italic the old renderer turned into raw code
 *   3. Frina's explicit list (minus her two wrong ones: „коригира“ and
 *      „придават“ are correct Bulgarian) + the placeholder + the leva price
 *   4. the Bulgarian proofreader over the text segments (gated, fail-soft)
 *   5. the blog dash rule (space, short dash, space)
 *   6. --commit: saves the row, syncs the shop (live mode gated), re-reads the
 *      shop copy and asserts the defects are gone.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// .env first, before any lib import reads process.env.
for (const line of readFileSync(path.resolve(".env"), "utf-8").split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const polish = await import("../src/lib/blog-polish");
const blog = await import("../src/lib/blog");
const publish = await import("../src/lib/blog-publish");
const { getSupabaseAdminClient } = await import("../src/lib/supabase/admin");

const COMMIT = process.argv.includes("--commit");
const RESTORE = process.argv.indexOf("--restore") >= 0 ? process.argv[process.argv.indexOf("--restore") + 1] : null;
const CC_BASE = (process.env.CLOUDCART_API_BASE ?? "https://drinkbring.com/api/v2").replace(/\/$/, "");
const CC_HEADERS = {
  "X-CloudCart-ApiKey": process.env.CLOUDCART_API_KEY ?? "",
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
};

type Row = {
  id: number;
  title: string;
  meta_title: string | null;
  meta_description: string | null;
  body_html: string;
  doc: import("../src/lib/blog-generate").BlogDoc | null;
  warnings: string[] | null;
  cloudcart_post_id: number | null;
};

// ---------------------------------------------------------------------------
// Deterministic fixes — Frina's list, Unicode word boundaries (JS \b fails on Cyrillic)
// ---------------------------------------------------------------------------
const W = (s: string) => new RegExp(`(?<![\\p{L}])${s}(?![\\p{L}])`, "gu");
const FIXES: Array<[RegExp, string, string]> = [
  [W("летно"), "лятно", "летно → лятно"],
  [W("Летно"), "Лятно", "Летно → Лятно"],
  [W("летна"), "лятна", "летна → лятна"],
  [W("Летна"), "Лятна", "Летна → Лятна"],
  [W("наряжи"), "нарежи", "наряжи → нарежи"],
  [W("яйчени"), "яйчни", "яйчени → яйчни"],
  [/свинско врат/gu, "свински врат", "свинско врат → свински врат"],
  [/пресаляват/gu, "пресоляват", "пресаляват → пресоляват"],
  [/джинджифиловото бира/gu, "джинджифиловата бира", "джинджифиловото бира → джинджифиловата бира"],
  [/джинджифилово бира/gu, "джинджифилова бира", "джинджифилово бира → джинджифилова бира"],
  [/до 50 лева/gu, "до 25 евро", "до 50 лева → до 25 евро"],
  // Post 3 shipped with the token unfilled. Gordon's London Dry: founded 1769
  // (Alexander Gordon, Southwark) — the brand's own „since 1769“ claim.
  [/\[\s*ДАННИ:\s*година на основаване\s*\]/giu, "1769 г.", "[ДАННИ: година на основаване] → 1769 г."],
];

function applyFixes(text: string, tally: Map<string, number>): string {
  let out = text;
  for (const [re, to, label] of FIXES) {
    const n = (out.match(re) ?? []).length;
    if (n) {
      tally.set(label, (tally.get(label) ?? 0) + n);
      out = out.replace(re, to);
    }
  }
  return out;
}

/** Inline tags the old renderer escaped inside FAQ answers / the snippet box. */
function unescapeInline(html: string): { html: string; n: number } {
  let n = 0;
  const out = html.replace(/&lt;(\/?)(strong|b|em|i)&gt;/g, (_m, slash: string, tag: string) => {
    n++;
    if (slash) return `</${tag}>`;
    if (tag === "strong" || tag === "b") return `<${tag} style="font-weight:700;color:#111;">`;
    return `<${tag}>`;
  });
  return { html: out, n };
}

/**
 * Walk the article: text between tags gets `fn`; JSON-LD script bodies get
 * `fnScript` (typo fixes are safe inside JSON strings, tag un-escaping is not).
 */
function mapText(html: string, fn: (t: string) => string, fnScript: (t: string) => string): string {
  const parts = html.split(/(<script[\s\S]*?<\/script>|<[^>]+>)/g);
  return parts
    .map((p) => {
      if (!p) return p;
      if (p.startsWith("<script")) {
        return p.replace(/^(<script[^>]*>)([\s\S]*)(<\/script>)$/, (_m, a: string, body: string, c: string) => a + fnScript(body) + c);
      }
      if (p.startsWith("<")) return p;
      return fn(p);
    })
    .join("");
}

/** Text segments worth proofreading (outside scripts, ≥ 4 words). */
function textSegments(html: string): Array<{ idx: number; text: string }> {
  const parts = html.split(/(<script[\s\S]*?<\/script>|<[^>]+>)/g);
  const out: Array<{ idx: number; text: string }> = [];
  parts.forEach((p, idx) => {
    if (!p || p.startsWith("<")) return;
    if (p.trim().split(/\s+/).length >= 4) out.push({ idx, text: p });
  });
  return out;
}

function defectReport(html: string): Record<string, number> {
  const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");
  return {
    "escaped tags": (html.match(/&lt;\/?(strong|b|em|i)&gt;/g) ?? []).length,
    "letno/letna": (text.match(/(?<![\p{L}])[Лл]етн[оа](?![\p{L}])/gu) ?? []).length,
    "listed typos": (text.match(/наряжи|яйчени|свинско врат|пресаляват|джинджифилово(то)? бира/gu) ?? []).length,
    placeholder: blog.hasPlaceholder(html) ? 1 : 0,
    "leva in prose": (text.match(/до \d+ лева/g) ?? []).length,
    "em dash": (text.match(/—/g) ?? []).length,
    "en dash": (text.match(/–/g) ?? []).length,
  };
}

async function ccGet(postId: number): Promise<{ content: string; name: string } | null> {
  const res = await fetch(`${CC_BASE}/posts/${postId}`, { headers: CC_HEADERS });
  if (!res.ok) return null;
  const j = (await res.json()) as { data?: { attributes?: { content?: string; name?: string } } };
  return { content: j.data?.attributes?.content ?? "", name: j.data?.attributes?.name ?? "" };
}

// ---------------------------------------------------------------------------
// --restore
// ---------------------------------------------------------------------------
if (RESTORE) {
  const b = JSON.parse(readFileSync(RESTORE, "utf-8")) as Row & { cloudcart_content: string | null };
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("no service role");
  const { error } = await sb
    .from("blog_posts")
    .update({ body_html: b.body_html, doc: b.doc, title: b.title, meta_title: b.meta_title, meta_description: b.meta_description, warnings: b.warnings ?? [] } as never)
    .eq("id", b.id);
  if (error) throw new Error(error.message);
  if (b.cloudcart_post_id && b.cloudcart_content != null) {
    const res = await fetch(`${CC_BASE}/posts/${b.cloudcart_post_id}`, {
      method: "PATCH",
      headers: CC_HEADERS,
      body: JSON.stringify({ data: { type: "posts", id: String(b.cloudcart_post_id), attributes: { name: b.title, content: b.cloudcart_content } } }),
    });
    console.log(`restored post ${b.id}: supabase ok, cloudcart ${res.status}`);
  } else {
    console.log(`restored post ${b.id}: supabase ok (no cloudcart copy in backup)`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Repair
// ---------------------------------------------------------------------------
const sb = getSupabaseAdminClient();
if (!sb) throw new Error("SUPABASE_SERVICE_ROLE_KEY missing");
const { data, error } = await sb
  .from("blog_posts")
  .select("id, title, meta_title, meta_description, body_html, doc, warnings, cloudcart_post_id")
  .eq("status", "published")
  .order("id", { ascending: true });
if (error) throw new Error(error.message);
const rows = (data ?? []) as Row[];
console.log(`${COMMIT ? "COMMIT" : "DRY RUN"} — ${rows.length} published posts\n`);

mkdirSync(".repair-backups", { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

for (const row of rows) {
  const tally = new Map<string, number>();
  const before = defectReport(row.body_html);

  // 1. backup (with the shop's current copy, for --restore)
  const cc = row.cloudcart_post_id ? await ccGet(row.cloudcart_post_id) : null;
  const backupFile = path.join(".repair-backups", `blog-${row.id}-${stamp}.json`);
  writeFileSync(backupFile, JSON.stringify({ ...row, cloudcart_content: cc?.content ?? null }, null, 1), "utf-8");

  // 2. + 3. deterministic
  const un = unescapeInline(row.body_html);
  if (un.n) tally.set("un-escaped inline tags", un.n);
  let html = mapText(
    un.html,
    (t) => polish.normalizeBlogDashes(applyFixes(t, tally)),
    (t) => polish.normalizeBlogDashes(applyFixes(t, tally)),
  );

  // 4. proofreader over the prose segments
  const segs = textSegments(html);
  const map: Record<string, string> = {};
  for (const s of segs) map[String(s.idx)] = s.text;
  const pr = await polish.proofreadTextMap(map);
  if (Object.keys(pr.accepted).length) {
    const parts = html.split(/(<script[\s\S]*?<\/script>|<[^>]+>)/g);
    for (const [idx, text] of Object.entries(pr.accepted)) parts[Number(idx)] = polish.normalizeBlogDashes(text);
    html = parts.join("");
  }

  // 5. sanitise exactly like an editor save would
  html = blog.sanitizeBlogHtml(html);

  // mirror the deterministic fixes into the doc
  let doc = row.doc;
  if (doc) {
    const fields = polish.collectTextFields(doc);
    const next: Record<string, string> = {};
    const docTally = new Map<string, number>();
    for (const [k, v] of Object.entries(fields)) next[k] = polish.normalizeBlogDashes(applyFixes(v, docTally));
    doc = polish.applyTextFields(doc, next);
  }

  const after = defectReport(html);
  const title = polish.normalizeBlogDashes(applyFixes(row.title, new Map()));
  console.log(`### post ${row.id} (cc ${row.cloudcart_post_id}) — ${row.title}`);
  console.log(`   before: ${JSON.stringify(before)}`);
  console.log(`   after:  ${JSON.stringify(after)}`);
  console.log(`   fixes:  ${[...tally.entries()].map(([k, v]) => `${k} ×${v}`).join("; ") || "none"}`);
  console.log(`   proofread: ${Object.keys(pr.accepted).length} segments changed, ${pr.rejected.length} rejected${pr.error ? `, ERROR ${pr.error}` : ""}`);
  for (const [idx, t] of Object.entries(pr.accepted).slice(0, 6)) {
    console.log(`     · ${map[idx].trim().slice(0, 90)}\n       → ${t.trim().slice(0, 90)}`);
  }
  console.log(`   backup: ${backupFile}`);

  if (!COMMIT) continue;

  const warnings = (row.warnings ?? []).filter((w) => !w.includes("[ДАННИ:"));
  const { error: updErr } = await sb
    .from("blog_posts")
    .update({ body_html: html, doc, title, warnings } as never)
    .eq("id", row.id);
  if (updErr) {
    console.log(`   ✖ supabase update failed: ${updErr.message}`);
    continue;
  }
  const sync = await publish.syncPublishedPost(row.id, { reason: "еднократна корекция по списъка на Фрина (2026-09)" });
  console.log(`   sync: ${JSON.stringify(sync)}`);
  if (sync.ok && sync.synced && row.cloudcart_post_id) {
    const live = await ccGet(row.cloudcart_post_id);
    const liveReport = live ? defectReport(live.content) : null;
    console.log(`   shop copy now: ${JSON.stringify(liveReport)} ${live && live.content === html ? "(byte-identical to ours)" : "(differs from ours)"}`);
  }
  console.log("");
}
