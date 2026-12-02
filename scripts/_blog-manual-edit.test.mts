/**
 * „Редактирай ръчно“ (manual article editor): the split/merge step must keep
 * the cover, table of contents, product + recipe cards, trust block, font
 * links and JSON-LD byte-for-byte, whatever happens to the prose; and the
 * server sanitiser must let that structure through.
 * Run: npx tsx --test scripts/_blog-manual-edit.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const me = await import("../src/lib/blog-manual-edit");
const { renderArticle } = await import("../src/lib/blog-generate");
const { sanitizeBlogHtml } = await import("../src/lib/blog");

const HERO = "https://cdn.example.com/hero.jpg";
const products = new Map([
  [11, { id: 11, name: "Уиски Glenfiddich 12 г.", category: "Уиски", priceEur: 39.9, image: "https://cdn.example.com/a.jpg", url: "https://drinkbring.com/product/a" }],
  [22, { id: 22, name: "Джин Hendrick's", category: "Джин", priceEur: 34.5, image: "https://cdn.example.com/b.jpg", url: "https://drinkbring.com/product/b" }],
]);

function article(): string {
  return renderArticle(
    {
      title: "Най-добрите уискита за подарък",
      slug: "uiski-podarak",
      meta_title: "Уиски за подарък",
      intro_html: "<p>Уискито е класически подарък за всеки повод.</p>",
      snippet_answer: "Кратък отговор за любопитните.",
      blocks: [
        { type: "section", heading: "Как да изберем", html: "<p>Първи абзац с <strong>важна</strong> дума.</p><ul><li>Едно</li><li>Две</li></ul>" },
        { type: "product", id: 11, best_for: "за начинаещи", intro_html: "<p>Мек и плодов.</p>" },
        { type: "section", heading: "Сервиране", html: "<p>Сервирай с малко вода.</p>" },
        { type: "recipe", name: "Хайбол", ingredients: "уиски; сода", glass: "хайбол", steps: ["Лед", "Уиски", "Сода"] },
        { type: "product", id: 22, best_for: "за коктейли" },
        { type: "section", heading: "Финал", html: "<p>Последен абзац.</p>" },
      ],
      faq: [{ q: "Колко струва?", a: "Зависи." }],
      closing_html: "<p>Наздраве!</p>",
    },
    products,
    { heroUrl: HERO, postType: "guide" },
  ).html;
}

/** What a browser hands back: the editor HTML with a placeholder's inner
 *  content re-serialised (attribute order, entities, closing slashes). */
function browserMangle(html: string): string {
  return html.replace(/&#9733;/g, "★").replace(/&nbsp;/g, " ").replace(/ \/>/g, ">");
}

const lockCount = (body: string) => me.splitForEditing(body).parts.locks.length;

test("untouched round-trip is byte-identical", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  const { html, restored } = me.mergeEdited(editorHtml, parts);
  assert.equal(restored, 0);
  assert.equal(html, body);
});

test("non-text blocks are locked, prose is editable", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  assert.match(parts.prefix, /fonts\.googleapis\.com/); // font links stay outside
  assert.match(parts.suffix, /application\/ld\+json/); // JSON-LD stays outside
  assert.match(parts.rootOpen, /max-width:720px/);
  const locked = parts.locks.join("\n");
  assert.ok(locked.includes(HERO), "cover is locked");
  assert.ok(locked.includes("<nav"), "table of contents is locked");
  assert.ok(locked.includes("Купи сега"), "product cards are locked");
  assert.ok(locked.includes("Рецепта"), "recipe card is locked");
  assert.ok(locked.includes("Защо да ни вярвате"), "trust block is locked");
  assert.equal((locked.match(/Купи сега/g) ?? []).length, 2);
  // Prose stays outside the locks, ready to type into.
  assert.ok(!locked.includes("Сервирай с малко вода"));
  assert.ok(editorHtml.includes("Сервирай с малко вода"));
  assert.ok(editorHtml.includes(`${me.LOCK_ATTR}="0" contenteditable="false"`));
});

test("text edits land, locked blocks come back verbatim even if the browser mangled them", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  const edited = browserMangle(editorHtml)
    .replace("Сервирай с малко вода.", "Сервирай с лед или малко вода.")
    .replace("Последен абзац.", "Нов край.");
  const { html, restored } = me.mergeEdited(edited, parts);
  assert.equal(restored, 0);
  assert.ok(html.includes("Сервирай с лед или малко вода."));
  assert.ok(html.includes("Нов край."));
  for (const lock of parts.locks) assert.ok(html.includes(lock), "every block verbatim");
  assert.ok(!html.includes(me.LOCK_ATTR), "no editor markers leak into the body");
  assert.ok(!html.includes("contenteditable"));
  assert.ok(html.startsWith(parts.prefix + parts.rootOpen));
  assert.ok(html.endsWith(parts.rootClose + parts.suffix));
});

test("a deleted paragraph is gone; a deleted card is put back in place", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  const cardIdx = parts.locks.findIndex((l) => l.includes("Glenfiddich"));
  assert.ok(cardIdx > 0);
  const card = new RegExp(`<div ${me.LOCK_ATTR}="${cardIdx}"[^>]*>`);
  const start = editorHtml.search(card);
  const end = editorHtml.indexOf(parts.locks[cardIdx], start) + parts.locks[cardIdx].length + "</div>".length;
  const edited = (editorHtml.slice(0, start) + editorHtml.slice(end)).replace(
    /<p[^>]*>Сервирай с малко вода\.<\/p>/,
    "",
  );
  const { html, restored } = me.mergeEdited(edited, parts);
  assert.equal(restored, 1);
  assert.ok(!html.includes("Сервирай с малко вода"));
  assert.ok(html.includes(parts.locks[cardIdx]));
  // Order of the locked blocks is preserved.
  let at = -1;
  for (const lock of parts.locks) {
    const pos = html.indexOf(lock);
    assert.ok(pos > at, "locked blocks keep their order");
    at = pos;
  }
});

test("everything deleted: all locked blocks still come back", () => {
  const body = article();
  const { parts } = me.splitForEditing(body);
  const { html, restored } = me.mergeEdited("", parts);
  assert.equal(restored, parts.locks.length);
  for (const lock of parts.locks) assert.ok(html.includes(lock));
});

test("duplicated or unknown placeholders are dropped", () => {
  const { editorHtml, parts } = me.splitForEditing(article());
  const first = editorHtml.match(new RegExp(`<div ${me.LOCK_ATTR}="0"[^>]*>`))![0];
  const dup = editorHtml + `${first}${parts.locks[0]}</div><div ${me.LOCK_ATTR}="999" contenteditable="false">x</div>`;
  const { html } = me.mergeEdited(dup, parts);
  assert.equal(html.split(parts.locks[0]).length - 1, 1);
  assert.ok(!html.includes(">x<"));
});

test("new bare tags from the toolbar get the article's styles; empty blocks are dropped", () => {
  const { editorHtml, parts } = me.splitForEditing(article());
  const edited =
    editorHtml +
    "<h2>Нова секция</h2><p>Текст с <b>удебелено</b> и <a href=\"https://drinkbring.com\">линк</a>.</p>" +
    "<ol><li>Първо</li></ol><p><br></p><h3></h3>";
  const { html } = me.mergeEdited(edited, parts);
  assert.ok(html.includes(`<h2 style="${me.PROSE_STYLES.h2}">Нова секция</h2>`));
  assert.ok(html.includes(`<b style="${me.PROSE_STYLES.b}">удебелено</b>`));
  assert.ok(html.includes(`<a href="https://drinkbring.com" style="${me.PROSE_STYLES.a}">`));
  assert.ok(html.includes(`<ol style="${me.PROSE_STYLES.ol}"><li style="${me.PROSE_STYLES.li}">Първо</li></ol>`));
  assert.ok(!/<p[^>]*><br><\/p>/.test(html));
  assert.ok(!/<h3[^>]*><\/h3>/.test(html));
});

test("editor styles mirror the renderer's (styleProse / h2)", () => {
  const body = article();
  // Every styled prose tag in a real article uses one of the PROSE_STYLES
  // strings for its tag (except the intro/snippet paragraphs, styled ad hoc).
  const { editorHtml, parts } = me.splitForEditing(body);
  let proseOnly = editorHtml;
  for (const lock of parts.locks) proseOnly = proseOnly.replace(lock, "");
  for (const tag of ["h2", "ul", "li", "strong", "a"] as const) {
    const re = new RegExp(`<${tag}\\b[^>]*style="([^"]*)"`, "g");
    for (const m of proseOnly.matchAll(re)) {
      assert.equal(m[1], me.PROSE_STYLES[tag], `<${tag}> style drifted from blog-generate.ts`);
    }
  }
  assert.ok(body.includes(`style="${me.PROSE_STYLES.p}"`));
  assert.ok(body.includes(`style="${me.PROSE_STYLES.h2}"`));
});

test("a body without the wrapper div still splits and round-trips", () => {
  const body = `<p>Едно</p><img src="${HERO}"><p>Две</p><div style="border:1px solid">карта</div>`;
  const { editorHtml, parts } = me.splitForEditing(body);
  assert.equal(parts.rootOpen, "");
  assert.equal(parts.locks.length, 2);
  assert.equal(me.mergeEdited(editorHtml, parts).html, body);
  const edited = editorHtml.replace("Две", "Три");
  assert.equal(me.mergeEdited(edited, parts).html, body.replace("Две", "Три"));
});

test("a paragraph that carries an image is locked, not editable", () => {
  assert.equal(lockCount(`<div><p>Текст</p><p><img src="${HERO}"></p></div>`), 1);
});

test("raw text inside JSON-LD never confuses the splitter", () => {
  const body = `<div><p>А</p><script type="application/ld+json">{"x":"</div>"}</script><p>Б</p></div>`;
  const { editorHtml, parts } = me.splitForEditing(body);
  assert.equal(parts.locks.length, 1);
  assert.equal(me.mergeEdited(editorHtml, parts).html, body);
});

test("server sanitiser keeps the generated structure through a manual save", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  const saved = sanitizeBlogHtml(me.mergeEdited(editorHtml.replace("Последен абзац.", "Нов край."), parts).html);
  assert.ok(saved.includes("Нов край."));
  assert.ok(saved.includes(HERO), "cover");
  assert.equal((saved.match(/Купи сега/g) ?? []).length, 2, "product cards");
  assert.match(saved, /<nav style="/, "table of contents box");
  assert.match(saved, /<h2 id="s-[a-z0-9-]+"/, "heading anchors");
  assert.match(saved, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com/, "web font");
  assert.match(saved, /<svg[^>]*><path d="/, "recipe icon");
  assert.match(saved, /application\/ld\+json/, "JSON-LD");
});

test("server sanitiser still drops foreign links, handlers and odd ids", () => {
  const dirty =
    `<link rel="stylesheet" href="https://evil.example.com/x.css">` +
    `<link rel="import" href="https://fonts.googleapis.com/x">` +
    `<svg onload="alert(1)"><path d="M0 0" onclick="x()"></path></svg>` +
    `<h2 id="__proto__">x</h2><h3 id="s-ok">y</h3>`;
  const out = sanitizeBlogHtml(dirty);
  assert.ok(!out.includes("evil.example.com"));
  assert.ok(!out.includes("rel=\"import\""));
  assert.ok(!/onload|onclick/.test(out));
  assert.ok(!out.includes("__proto__"));
  assert.ok(out.includes(`<h3 id="s-ok">`));
});

// ---------------------------------------------------------------------------
// Hero swap (image step) + editable parts of locked blocks.
// ---------------------------------------------------------------------------

test("setHeroImage repoints the existing hero and its JSON-LD, nothing else moves", () => {
  const body = article();
  const NEW = "https://cdn.example.com/new-hero.jpg";
  const out = me.setHeroImage(body, NEW, "Ново")!;
  assert.ok(out, "root found");
  assert.ok(!out.includes(HERO), "old hero gone everywhere");
  assert.equal((out.match(/new-hero\.jpg/g) ?? []).length, body.split(HERO).length - 1, "every old hero spot (img, BlogPosting, Recipe) now points at the new one");
  // Everything except the hero URL and the JSON-LD is byte-identical.
  const strip = (h: string) =>
    h.split(HERO).join("X").split(NEW).join("X").replace(/<script[\s\S]*<\/script>/, "");
  assert.equal(strip(out), strip(body));
});

test("setHeroImage inserts the renderer's hero line when the article has none", () => {
  const noHero = renderArticle(
    { title: "Т", slug: "t", intro_html: "<p>Увод.</p>", blocks: [{ type: "section", heading: "А", html: "<p>Б.</p>" }] },
    new Map(),
    { postType: "guide" },
  ).html;
  const NEW = "https://cdn.example.com/first.jpg";
  const out = me.setHeroImage(noHero, NEW, "Т")!;
  const withHero = renderArticle(
    { title: "Т", slug: "t", intro_html: "<p>Увод.</p>", blocks: [{ type: "section", heading: "А", html: "<p>Б.</p>" }] },
    new Map(),
    { postType: "guide", heroUrl: NEW },
  ).html;
  const squash = (h: string) => h.replace(/<script[\s\S]*<\/script>/, "").replace(/\s+/g, " ");
  const ld = (h: string) => JSON.parse(/<script[^>]*>([\s\S]*?)<\/script>/.exec(h)![1]);
  assert.equal(squash(out), squash(withHero), "same markup as a fresh render with that hero");
  assert.deepEqual(ld(out), ld(withHero), "same JSON-LD (key order aside)");
});

test("setHeroImage returns null for a body with no article root", () => {
  assert.equal(me.setHeroImage("<p>само текст</p>", "https://x/y.jpg", "a"), null);
});

test("classifyLock names every locked block of a rendered article", () => {
  const { parts } = me.splitForEditing(article());
  const kinds = parts.locks.map((l) => me.classifyLock(l));
  assert.deepEqual(kinds, ["cover", "toc", "product", "recipe", "product", "trust"]);
  assert.equal(me.classifyLock("<table><tr><td>a</td></tr></table>"), "table");
  assert.equal(me.classifyLock('<table role="presentation"><tr><td>a</td></tr></table>'), "other");
});

test("buildToc reproduces the renderer's table of contents byte for byte", () => {
  const { parts } = me.splitForEditing(article());
  const toc = parts.locks.find((l) => me.classifyLock(l) === "toc")!;
  const items = [...toc.matchAll(/href="#([^"]+)"[^>]*>([^<]*)</g)].map((m) => ({ id: m[1], text: m[2] }));
  assert.ok(items.length >= 3);
  assert.equal(me.buildToc(items), toc);
});

test("cleanInline keeps text, bold, italic and line breaks only", () => {
  assert.equal(me.cleanInline('<span style="x">Едно</span> <b class="y">две</b><br><br>'), "Едно <b>две</b>");
  assert.equal(me.cleanInline('<a href="javascript:x">линк</a><script>alert(1)</script>'), "линк");
  assert.equal(me.cleanInline("<em>ок</em>"), "<em>ок</em>");
});

test("bestForInner rebuilds the star tag from what was typed", () => {
  assert.equal(me.bestForInner("★ за подарък"), "&#9733;&nbsp;за подарък");
  assert.equal(me.bestForInner("за <b>начинаещи</b> & любопитни"), "&#9733;&nbsp;за начинаещи &amp; любопитни");
});

test("mergeEdited uses a replacement block and keeps the others verbatim", () => {
  const body = article();
  const { editorHtml, parts } = me.splitForEditing(body);
  const trustIdx = parts.locks.findIndex((l) => me.classifyLock(l) === "trust");
  const { html } = me.mergeEdited(editorHtml, parts, { replacements: { [trustIdx]: "<div>НОВО</div>" } });
  assert.ok(html.includes("<div>НОВО</div>"));
  assert.ok(!html.includes("Защо да ни вярвате"));
  assert.equal(html.replace("<div>НОВО</div>", parts.locks[trustIdx]), body);
});
