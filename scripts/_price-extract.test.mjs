import { test } from "node:test";
import assert from "node:assert/strict";
import { extractOffer } from "../src/lib/price-extract.mjs";

const jsonLdEur = `<html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Product","name":"Macallan 12 Double Cask 700ml","image":"https://x.bg/m12.jpg","offers":{"@type":"Offer","price":"66.00","priceCurrency":"EUR"}}
</script></head><body></body></html>`;

test("reads a JSON-LD Product price, name, volume and image", () => {
  const o = extractOffer(jsonLdEur, "https://x.bg/p");
  assert.equal(o.priceEur, 66);
  assert.equal(o.name, "Macallan 12 Double Cask 700ml");
  assert.equal(o.volumeMl, 700);
  assert.equal(o.image, "https://x.bg/m12.jpg");
});

const jsonLdBgn = `<script type="application/ld+json">{"@type":"Product","name":"Test 0,7 л","offers":{"price":"195.583","priceCurrency":"BGN"}}</script>`;

test("converts a BGN JSON-LD price to EUR", () => {
  const o = extractOffer(jsonLdBgn, "https://x.bg/p");
  assert.equal(o.priceEur, 100); // 195.583 / 1.95583
  assert.equal(o.volumeMl, 700);
});

const ogMeta = `<html><head>
<meta property="og:title" content="Bushmills 10 Single Malt"/>
<meta property="og:image" content="https://x.bg/b10.jpg"/>
<meta property="product:price:amount" content="34.90"/>
<meta property="product:price:currency" content="EUR"/>
</head><body></body></html>`;

test("falls back to Open Graph price meta", () => {
  const o = extractOffer(ogMeta, "https://x.bg/p");
  assert.equal(o.priceEur, 34.9);
  assert.equal(o.name, "Bushmills 10 Single Malt");
  assert.equal(o.image, "https://x.bg/b10.jpg");
});

const heuristic = `<html><head><title>Балантайнс 0,7 л</title></head>
<body><div class="price">Крайна цена: 24,50 €</div></body></html>`;

test("falls back to a heuristic body price scan", () => {
  const o = extractOffer(heuristic, "https://x.bg/p");
  assert.equal(o.priceEur, 24.5);
});

const noPrice = `<html><head><title>Blog post about whisky</title></head><body><p>No price here.</p></body></html>`;

test("returns null when there is no extractable price", () => {
  assert.equal(extractOffer(noPrice, "https://x.bg/p"), null);
});

const relImage = `<html><head>
<meta property="og:title" content="Rel Image Bottle"/>
<meta property="og:image" content="/media/bottle.jpg"/>
<meta property="product:price:amount" content="19.99"/>
<meta property="product:price:currency" content="EUR"/>
</head><body></body></html>`;

test("resolves a relative image URL against the page URL", () => {
  const o = extractOffer(relImage, "https://shop.bg/p/rel-image-bottle");
  assert.equal(o.image, "https://shop.bg/media/bottle.jpg");
  assert.equal(o.priceEur, 19.99);
});

const arrayImage = `<script type="application/ld+json">{"@type":"Product","name":"Arr 700ml","image":[{"@type":"ImageObject","url":"https://x.bg/a.jpg"}],"offers":{"price":"50","priceCurrency":"EUR"}}</script>`;
test("unwraps a JSON-LD image given as an array of ImageObject", () => {
  const o = extractOffer(arrayImage, "https://x.bg/p");
  assert.equal(o.image, "https://x.bg/a.jpg");
  assert.equal(o.priceEur, 50);
});

const multiSource = `<html><head>
<meta property="og:price:amount" content="99.00"/>
<meta property="og:price:currency" content="EUR"/>
<script type="application/ld+json">{"@type":"Product","name":"Both 700ml","offers":{"price":"66.00","priceCurrency":"EUR"}}</script>
</head><body></body></html>`;
test("JSON-LD price wins over Open Graph when both are present", () => {
  const o = extractOffer(multiSource, "https://x.bg/p");
  assert.equal(o.priceEur, 66);
});

const multiOffer = `<script type="application/ld+json">{"@type":"Product","name":"Multi 700ml","offers":[{"@type":"Offer"},{"@type":"Offer","price":"42.00","priceCurrency":"EUR"}]}</script>`;
test("scans past an offer with no price to the next usable one", () => {
  const o = extractOffer(multiOffer, "https://x.bg/p");
  assert.equal(o.priceEur, 42);
});
