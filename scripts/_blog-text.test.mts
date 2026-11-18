/**
 * Blog text hygiene (Frina, 11 Sep): „ – “ dashes, no leaked <strong>, the
 * recurring spelling slips. Run: npx tsx --test scripts/_blog-text.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const bt = await import("../src/lib/blog-text");

test("dashes: em dash, spaced hyphen, unspaced en dash → „ – “", () => {
  assert.equal(bt.normalizeDashes("Уиски — напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски—напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски - напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски -- напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски–напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски  –напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски &mdash; напитка"), "Уиски – напитка");
  assert.equal(bt.normalizeDashes("Уиски&nbsp;&mdash; напитка"), "Уиски – напитка");
});

test("dashes: ranges, hyphenated words, dates and line starts", () => {
  assert.equal(bt.normalizeDashes("12—15 €"), "12–15 €");
  assert.equal(bt.normalizeDashes("40 - 43%"), "40–43%");
  assert.equal(bt.normalizeDashes("12–15 €"), "12–15 €");
  assert.equal(bt.normalizeDashes("джин-тоник на 2026-10-22"), "джин-тоник на 2026-10-22");
  assert.equal(bt.normalizeDashes("-5°C е студено"), "-5°C е студено");
  assert.equal(bt.normalizeDashes("— Да, разбира се.\n- второ"), "– Да, разбира се.\n– второ");
  const once = bt.normalizeDashes("А — Б - В–Г 1—2");
  assert.equal(once, "А – Б – В – Г 1–2");
  assert.equal(bt.normalizeDashes(once), once, "idempotent");
});

test("HTML: dashes only in visible text, never in attributes/CSS", () => {
  const html = `<p style="width:calc(100% - 8px)">Виж <a href="/a--b">това</a>— и още - много</p>`;
  assert.equal(
    bt.polishBlogHtml(html),
    `<p style="width:calc(100% - 8px)">Виж <a href="/a--b">това</a> – и още – много</p>`,
  );
});

test("<strong>: escaped, markdown and broken forms never survive as text", () => {
  assert.equal(bt.stripStrongTags("&lt;strong&gt;Отговор:&lt;/strong&gt; да"), "Отговор: да");
  assert.equal(bt.stripStrongTags("&amp;lt;strong&amp;gt;Да&amp;lt;/strong&amp;gt;"), "Да");
  assert.equal(bt.stripStrongTags("<strong>Да</strong>, <b>разбира се</b>"), "Да, разбира се");
  assert.equal(bt.stripStrongTags("**Съвет:** охлади"), "Съвет: охлади");
  assert.equal(bt.stripStrongTags("<strongСъвет: охлади"), "Съвет: охлади");
  assert.equal(bt.stripStrongTags("ред<br>нов <blockquote>ц</blockquote>"), "ред<br>нов <blockquote>ц</blockquote>");

  const body = bt.polishBlogHtml("<p>&lt;strong&gt;Важно:&lt;/strong&gt; **охлади** бутилката</p>");
  assert.equal(body, "<p>Важно: <strong>охлади</strong> бутилката</p>");
  assert.ok(!/&lt;\/?strong/.test(body));
});

test("<strong>: unbalanced real tags are closed per block, orphans dropped", () => {
  assert.equal(
    bt.balanceStrongTags("<p><strong>Съвет: охлади</p><p>Следващ абзац</p>"),
    "<p><strong>Съвет: охлади</strong></p><p>Следващ абзац</p>",
  );
  assert.equal(bt.balanceStrongTags("<p>Текст</strong> още</p>"), "<p>Текст още</p>");
  assert.equal(
    bt.balanceStrongTags(`<p><strong style="font-weight:700">А</strong> и <b>Б</b></p>`),
    `<p><strong style="font-weight:700">А</strong> и <b>Б</b></p>`,
  );
  assert.equal(bt.balanceStrongTags("<p><strong> </strong>x</p>"), "<p> x</p>");
});

test("JSON-LD strings are cleaned too (FAQ text is shown by Google)", () => {
  const html = `<script type="application/ld+json">{"a":"\\u003cstrong>Да\\u003c/strong> — летно"}</script>`;
  const out = bt.polishBlogHtml(html);
  const json = JSON.parse(out.replace(/^<script[^>]*>|<\/script>$/g, ""));
  assert.equal(json.a, "Да – лятно");
});

test("spelling safety net for the slips Frina flagged", () => {
  assert.equal(bt.fixBlogSpelling("Летно меню и летна вечер"), "Лятно меню и лятна вечер");
  assert.equal(bt.fixBlogSpelling("летни коктейли, пролетна салата"), "летни коктейли, пролетна салата");
  assert.equal(bt.fixBlogSpelling("корегира киселината"), "коригира киселината");
  assert.equal(bt.fixBlogSpelling("свинско врат на скара"), "свински врат на скара");
  assert.equal(bt.fixBlogSpelling("Наряжи лимона, наряза го"), "Нарежи лимона, наряза го");
  assert.equal(bt.fixBlogSpelling("изключително напитка, изключително вкусна"), "изключителна напитка, изключително вкусна");
});

test("cleanBlogDoc: plain fields lose markup, HTML fields keep real bold, slug untouched", () => {
  const doc = bt.cleanBlogDoc({
    title: "Уиски — пълно ръководство",
    slug: "uiski--rakovodstvo",
    intro_html: "<p><strong>Летно</strong> уиски - защо не?</p>",
    faq: [{ q: "Кое е <strong>най-доброто</strong>?", a: "&lt;strong&gt;Зависи&lt;/strong&gt; — от повода." }],
    blocks: [{ type: "product", id: 7, best_for: "**Подарък**" }],
  });
  assert.equal(doc.title, "Уиски – пълно ръководство");
  assert.equal(doc.slug, "uiski--rakovodstvo");
  assert.equal(doc.intro_html, "<p><strong>Лятно</strong> уиски – защо не?</p>");
  assert.deepEqual(doc.faq, [{ q: "Кое е най-доброто?", a: "Зависи – от повода." }]);
  assert.deepEqual(doc.blocks, [{ type: "product", id: 7, best_for: "Подарък" }]);
});

test("proofread fixes land in visible text, JSON-LD and SEO fields, never in markup", async () => {
  const pr = await import("../src/lib/blog-proofread");
  const article = {
    title: "Летни коктейли",
    meta_title: null,
    meta_description: "Зряла банан и ром.",
    body_html:
      `<p class="зряла банан">Зряла банан и <a href="/зряла банан">зряла банан</a>.</p>` +
      `<script type="application/ld+json">{"text":"Зряла банан"}</script>`,
  };
  const { article: out, applied } = pr.applyCorrections(article, [
    { wrong: "Зряла банан", right: "Зрял банан" },
    { wrong: "зряла банан", right: "зрял банан" },
  ]);
  assert.equal(applied.length, 2);
  assert.equal(out.meta_description, "Зрял банан и ром.");
  assert.ok(out.body_html.includes(`class="зряла банан"`), "attribute untouched");
  assert.ok(out.body_html.includes(`href="/зряла банан"`), "link untouched");
  assert.ok(out.body_html.includes(`>Зрял банан и <a`));
  assert.ok(out.body_html.includes(`>зрял банан</a>`));
  assert.ok(out.body_html.includes(`"text": "Зрял банан"`));
  assert.equal(out.title, article.title);
  const fp = pr.articleFingerprint(out);
  assert.equal(fp, pr.articleFingerprint({ ...out }), "fingerprint is stable");
  assert.notEqual(fp, pr.articleFingerprint(article));
});
