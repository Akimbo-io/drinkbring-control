import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBingOrganic, parseDdgHtml } from "../src/lib/web-search.mjs";

const realUrl = "https://drinklink.bg/nikka-from-the-barrel/";
const bingHref =
  "https://www.bing.com/ck/a?!&&p=1&u=a1" + Buffer.from(realUrl).toString("base64url") + "&ntb=1";
const bingHtml = `<html><body><ol id="b_results">
<li class="b_algo"><h2><a href="${bingHref}">Nikka From The Barrel | drinklink</a></h2><div class="b_caption"><p>Купи Nikka на топ цена.</p></div></li>
<li class="b_ad"><h2><a href="https://ad.example/x">Реклама</a></h2></li>
<li class="b_algo"><h2><a href="/relative/path">No scheme</a></h2><p>skip</p></li>
</ol></body></html>`;

test("parseBingOrganic decodes ck/a redirects, skips ads and schemeless links", () => {
  const hits = parseBingOrganic(bingHtml);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, realUrl);
  assert.match(hits[0].title, /Nikka From The Barrel/);
  assert.match(hits[0].snippet, /цена/i);
});

const ddgHtml = `<html><body>
<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://whiskydrink.bg/nikka.html")}&rut=x">Nikka | whiskydrink</a><a class="result__snippet">Топ цена за Nikka</a></div>
<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://vinaritrade.com/bg/p/i1")}">Nikka | vinaritrade</a></div>
<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://whiskydrink.bg/nikka.html")}&rut=y">Nikka dup</a></div>
</body></html>`;

test("parseDdgHtml decodes uddg redirects and dedupes by URL", () => {
  const hits = parseDdgHtml(ddgHtml);
  assert.equal(hits.length, 2); // third result is a duplicate of the first
  assert.equal(hits[0].url, "https://whiskydrink.bg/nikka.html");
  assert.match(hits[0].snippet, /цена/i);
  assert.equal(hits[1].url, "https://vinaritrade.com/bg/p/i1");
});

test("parseDdgHtml decodes uddg exactly once, preserving encoded reserved chars", () => {
  const real = "https://shop.bg/p?q=A%26B"; // %26 is a literal ampersand in the value
  const href = `//duckduckgo.com/l/?uddg=${encodeURIComponent(real)}&rut=z`;
  const html = `<div class="result__body"><a class="result__a" href="${href}">A and B</a></div>`;
  const hits = parseDdgHtml(html);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, real); // NOT "https://shop.bg/p?q=A&B"
});
