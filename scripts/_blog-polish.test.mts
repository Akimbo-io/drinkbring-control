/**
 * Pure helpers of the blog polish pass (dashes, placeholders, inline HTML,
 * proofread validation). No network, no Claude call.
 * Run: npx tsx --test scripts/_blog-polish.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const polish = await import("../src/lib/blog-polish");
const blog = await import("../src/lib/blog");

test("normalizeBlogDashes: em dash and spaced en dash become ' - '", () => {
  assert.equal(polish.normalizeBlogDashes("Уиски — за подарък"), "Уиски - за подарък");
  assert.equal(polish.normalizeBlogDashes("Уиски—за подарък"), "Уиски - за подарък");
  assert.equal(polish.normalizeBlogDashes("Уиски – за подарък"), "Уиски - за подарък");
  assert.equal(polish.normalizeBlogDashes("Уиски ― за подарък"), "Уиски - за подарък");
});

test("normalizeBlogDashes: numeric ranges get a bare hyphen, no spaces", () => {
  assert.equal(polish.normalizeBlogDashes("40–43%"), "40-43%");
  assert.equal(polish.normalizeBlogDashes("12 — 15 години"), "12-15 години");
});

test("normalizeBlogDashes: unspaced en dash between words becomes ' - '", () => {
  assert.equal(polish.normalizeBlogDashes("вино–храна"), "вино - храна");
});

test("normalizeBlogDashes: leaves hyphens, HTML and line breaks alone", () => {
  const html = "<p>Gordon's — лондонски джин.</p>\n<p>Cross-sell – да.</p>";
  assert.equal(
    polish.normalizeBlogDashes(html),
    "<p>Gordon's - лондонски джин.</p>\n<p>Cross-sell - да.</p>",
  );
  assert.equal(polish.normalizeBlogDashes("вече - добре"), "вече - добре");
});

test("hasPlaceholder: catches both bracket styles, any case", () => {
  assert.equal(blog.hasPlaceholder("x [ДАННИ: година] y"), true);
  assert.equal(blog.hasPlaceholder("x (Данни: година на основаване) y"), true);
  assert.equal(blog.hasPlaceholder("x [данни : число] y"), true);
  assert.equal(blog.hasPlaceholder("данни за продукта"), false);
  assert.equal(blog.hasPlaceholder(""), false);
});

test("levaMentions: counts prices written in leva, ignores words", () => {
  assert.equal(polish.levaMentions("уиски до 50 лева"), 1);
  assert.equal(polish.levaMentions("около 30 лв. и 45лв"), 2);
  assert.equal(polish.levaMentions("до 25 евро; левакът"), 0);
});

test("inlineHtml: keeps strong/em/a, drops block tags and scripts, keeps text", () => {
  assert.equal(polish.inlineHtml("Да, <strong>Highball</strong> е добър."), "Да, <strong>Highball</strong> е добър.");
  assert.equal(polish.inlineHtml("<p>Да</p><script>x()</script>"), "Да");
  assert.equal(polish.inlineHtml('<a href="https://drinkbring.com/x" onclick="y()">link</a>'), '<a href="https://drinkbring.com/x">link</a>');
});

test("stripTags: removes every tag, keeps the words", () => {
  assert.equal(polish.stripTags("Как да пия <strong>уиски</strong> на барбекю"), "Как да пия уиски на барбекю");
});

test("collectTextFields / applyTextFields round-trip every prose field", () => {
  const doc = {
    title: "T",
    meta_title: "MT",
    meta_description: "MD",
    snippet_answer: "S",
    intro_html: "<p>I</p>",
    blocks: [
      { type: "section", heading: "H", html: "<p>B</p>" },
      { type: "product", id: 5, best_for: "BF", intro_html: "<p>PI</p>" },
      { type: "recipe", name: "R", ingredients: "a, b", glass: "G", steps: ["s1", "s2"] },
    ],
    faq: [{ q: "Q1", a: "A1" }],
    closing_html: "<p>C</p>",
    slug: "keep-me",
    tags: ["x"],
  };
  const fields = polish.collectTextFields(doc as never);
  assert.deepEqual(Object.keys(fields).sort(), [
    "blocks.0.heading", "blocks.0.html", "blocks.1.best_for", "blocks.1.intro_html",
    "blocks.2.glass", "blocks.2.ingredients", "blocks.2.name", "blocks.2.steps.0", "blocks.2.steps.1",
    "closing_html", "faq.0.a", "faq.0.q", "intro_html", "meta_description", "meta_title",
    "snippet_answer", "title",
  ]);
  const out = polish.applyTextFields(doc as never, { "faq.0.a": "A1 fixed", "blocks.2.steps.1": "s2 fixed" });
  assert.equal((out.faq as Array<{ a: string }>)[0].a, "A1 fixed");
  assert.equal(((out.blocks as Array<{ steps?: string[] }>)[2].steps as string[])[1], "s2 fixed");
  assert.equal(out.slug, "keep-me");
  // the input is not mutated
  assert.equal((doc.faq[0] as { a: string }).a, "A1");
});

test("acceptProofread: same tags and sane length pass, anything else is rejected", () => {
  const before = { "faq.0.a": "Да, <strong>Highball</strong> е летно парти.", "title": "Уиски" };
  const after = { "faq.0.a": "Да, <strong>Highball</strong> е лятно парти.", "title": "Уиски за подарък от три страници текст, което е много по-дълго" };
  const r = polish.acceptProofread(before, after as never);
  assert.deepEqual(Object.keys(r.accepted), ["faq.0.a"]);
  assert.equal(r.rejected.length, 1);
  // a tag added or removed is rejected
  const r2 = polish.acceptProofread({ a: "<p>x y</p>" }, { a: "x y" });
  assert.equal(Object.keys(r2.accepted).length, 0);
  // a [ДАННИ:] token must survive verbatim
  const r3 = polish.acceptProofread({ a: "цена [ДАННИ: число] лв" }, { a: "цена 12 лв" });
  assert.equal(Object.keys(r3.accepted).length, 0);
  // non-string or missing keys are ignored, never applied
  const r4 = polish.acceptProofread({ a: "x" }, { a: 5, b: "y" } as never);
  assert.equal(Object.keys(r4.accepted).length, 0);
});

test("encode/decode text blocks round-trip, tolerate fences and drop unknown keys", () => {
  const map = { "faq.0.a": "Да, „batch\": смеси всичко.\nВтори ред.", "title": "Уиски за подарък" };
  const encoded = polish.encodeTextBlocks(map);
  assert.ok(encoded.startsWith("@@faq.0.a\n"));
  const decoded = polish.decodeTextBlocks("```\n" + encoded + "\n@@bogus\nx\n```", Object.keys(map));
  assert.deepEqual(decoded, map);
});

test("acceptProofread keeps the original's surrounding whitespace and rejects entity changes", () => {
  const r = polish.acceptProofread({ a: " летно парти\n" }, { a: "лятно парти" });
  assert.equal(r.accepted.a, " лятно парти\n");
  const r2 = polish.acceptProofread({ a: "&#9733;&nbsp;Най-добро за летно парти" }, { a: "★ Най-добро за лятно парти" });
  assert.equal(Object.keys(r2.accepted).length, 0);
  const r3 = polish.acceptProofread({ a: "  same text  " }, { a: "same text" });
  assert.deepEqual(r3, { accepted: {}, rejected: [] });
});

test("acceptProofread refuses a first-letter case flip (drop-cap continuation)", () => {
  const r = polish.acceptProofread({ a: "етните коктейли не се раждат" }, { a: "Етните коктейли не се раждат" });
  assert.deepEqual(r, { accepted: {}, rejected: ["a"] });
  const r2 = polish.acceptProofread({ a: "Наредди резените" }, { a: "Нареди резените" });
  assert.equal(r2.accepted.a, "Нареди резените");
});
