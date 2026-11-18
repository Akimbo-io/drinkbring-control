/**
 * Header-marker parsing for generateAiDescription's response format.
 *
 *   npx tsx scripts/_seo-marker.test.mts
 *
 * The risk this covers: the marker lines are peeled off the top of the model's
 * answer, so a missing or reordered marker must never swallow the first line of
 * the description (which is what a naive `lines.slice(2)` would do).
 */
import assert from "node:assert/strict";
import { normalizeSeoDescription } from "../src/lib/ai-enrichment";

/* --- normalizeSeoDescription ------------------------------------------- */

// Under the ceiling: passes through untouched.
const short = "Сухо бяло вино Пино Гриджо от Пулия, 750 мл. Върви с риба и морски дарове.";
assert.equal(normalizeSeoDescription(short), short);

// Over the ceiling: cut back to a whole sentence, never ellipsised mid-word.
const long =
  "Сухо бяло вино Пино Гриджо от Пулия, 750 мл, с нос на бяло цвете, зелена ябълка и цитрус. " +
  "Ферментира при контролирана температура и отлежава кратко на фини утайки, което му дава закръгленост.";
const cut = normalizeSeoDescription(long)!;
assert.ok(cut.length <= 160, `too long: ${cut.length}`);
assert.ok(!cut.endsWith("…"), "must not trail off");
assert.ok(cut.endsWith("."), `should end on a sentence, got: ${cut}`);

// Regression: a model overshoot whose only sentence break is very early used to
// fall through to a bare word cut and strand a preposition („…или директно от"),
// which is the exact defect this field exists to fix. It must land on a clause.
const dangling =
  "Belvedere Ginger Zest е полска водка с джинджифил и цитрус. Балансирана топлина " +
  "и свеж финал, чудесна за Moscow Mule, джинджирова бира с лайм или директно от фризера.";
const clean = normalizeSeoDescription(dangling)!;
assert.ok(clean.length <= 160, `too long: ${clean.length}`);
assert.ok(!/\s(от|за|с|и|или|на|в)$/.test(clean), `strands a preposition: ${clean}`);
assert.ok(clean.endsWith("."), `should read finished: ${clean}`);
assert.ok(clean.length >= 60, `cut too aggressively: ${clean.length}`);

// Empty-ish input is null, not "".
assert.equal(normalizeSeoDescription(""), null);
assert.equal(normalizeSeoDescription("   "), null);
assert.equal(normalizeSeoDescription(null), null);

// HTML and newlines are flattened.
assert.equal(normalizeSeoDescription("<p>Бяло\n  вино</p>"), "Бяло вино");

/* --- header peeling ----------------------------------------------------- */
// Mirrors the loop in generateAiDescription; kept here so the ordering rules
// are pinned without paying for a live model call.
const SUBHEADING_MARKER = /^ПОДЗАГЛАВИЕ:\s*(.*)$/iu;
const SEO_MARKER = /^SEO:\s*(.*)$/iu;

function peel(text: string) {
  const lines = text.split("\n");
  let i = 0;
  let subheading: string | null = null;
  let seoDescription: string | null = null;
  for (; i < lines.length && i < 2; i++) {
    const line = lines[i]?.trim() ?? "";
    const sub = SUBHEADING_MARKER.exec(line);
    if (sub) {
      subheading = sub[1].trim();
      continue;
    }
    const seo = SEO_MARKER.exec(line);
    if (seo) {
      seoDescription = seo[1].trim();
      continue;
    }
    break;
  }
  return { description: lines.slice(i).join("\n").trim(), subheading, seoDescription };
}

// Both markers present, in the documented order.
let r = peel("ПОДЗАГЛАВИЕ: Вино Тагаро 750 мл 12%\nSEO: Мета текст.\n\nПърви абзац.\n\nВтори абзац.");
assert.equal(r.subheading, "Вино Тагаро 750 мл 12%");
assert.equal(r.seoDescription, "Мета текст.");
assert.equal(r.description, "Първи абзац.\n\nВтори абзац.");

// Markers swapped: still both found, body still intact.
r = peel("SEO: Мета текст.\nПОДЗАГЛАВИЕ: Вино Тагаро\n\nПърви абзац.");
assert.equal(r.subheading, "Вино Тагаро");
assert.equal(r.seoDescription, "Мета текст.");
assert.equal(r.description, "Първи абзац.");

// SEO line missing: subheading parsed, description keeps its real first line.
r = peel("ПОДЗАГЛАВИЕ: Вино Тагаро\n\nПърви абзац.");
assert.equal(r.subheading, "Вино Тагаро");
assert.equal(r.seoDescription, null);
assert.equal(r.description, "Първи абзац.");

// No markers at all: nothing is eaten.
r = peel("Първи абзац.\n\nВтори абзац.");
assert.equal(r.subheading, null);
assert.equal(r.seoDescription, null);
assert.equal(r.description, "Първи абзац.\n\nВтори абзац.");

// Only SEO: the description's first line survives.
r = peel("SEO: Мета текст.\nПърви абзац.");
assert.equal(r.seoDescription, "Мета текст.");
assert.equal(r.subheading, null);
assert.equal(r.description, "Първи абзац.");

console.log("✅ seo-marker: all assertions passed");
