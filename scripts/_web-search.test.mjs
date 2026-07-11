import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBingOrganic } from "../src/lib/web-search.mjs";

const html = `<html><body><ol id="b_results">
<li class="b_algo"><h2><a href="https://vinoteca.bg/macallan-12">Macallan 12 Double Cask | Vinoteca</a></h2><div class="b_caption"><p>Купи Macallan 12 на топ цена.</p></div></li>
<li class="b_algo"><h2><a href="https://shop.example/macallan">Macallan 12 - shop.example</a></h2><p>Цена 66 лв.</p></li>
<li class="b_ad"><h2><a href="https://ad.example/x">Реклама</a></h2></li>
<li class="b_algo"><h2><a href="/relative/path">No scheme</a></h2><p>skip me</p></li>
</ol></body></html>`;

test("parseBingOrganic extracts organic results, skipping ads and schemeless links", () => {
  const hits = parseBingOrganic(html);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].url, "https://vinoteca.bg/macallan-12");
  assert.match(hits[0].title, /Macallan 12/);
  assert.match(hits[0].snippet, /цена/i);
  assert.equal(hits[1].url, "https://shop.example/macallan");
});
