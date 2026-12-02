/**
 * Stock-agency comps must never become a product slide.
 *
 * Found on Bombay Sapphire: the search's best-titled, cleanest-background
 * results were all Alamy, whose comps carry a black watermark bar across the
 * bottom fifth. The vision gate approves them — it is asked "is this the right
 * product?", and it is — so nothing downstream stopped them.
 *
 * Run: npx tsx --test scripts/_unusable-source.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isUnusableSource } from "../src/lib/image-search";

test("watermarked stock hosts are rejected", () => {
  for (const url of [
    "https://c8.alamy.com/comp/FCNGHX/bottle-of-bombay-sapphire-gin-on-a-white-background-FCNGHX.jpg",
    "https://thumbs.dreamstime.com/z/bombay-sapphire-gin-bottle-217297386.jpg",
    "https://www.alamy.com/aggregator-api/download?url=https://c8.alamy.com/comp/2J176PC/x.jpg",
    "https://image.shutterstock.com/image-photo/gin-bottle-260nw-123.jpg",
    "https://stock.adobe.com/images/gin/12345",
  ]) {
    assert.ok(isUnusableSource(url), `should reject ${url}`);
  }
});

test("3D-model marketplaces are rejected — those are renders, not photos", () => {
  assert.ok(
    isUnusableSource(
      "https://img-new.cgtrader.com/items/1910752/2d45d73d02/bombay-sapphire-70cl-bottle-3d-model",
    ),
  );
});

test("real shops and brand CDNs are kept", () => {
  // Every one of these produced a usable slide in a live run.
  for (const url of [
    "https://www.cuttycellars.com.au/cdn/shop/files/image_72296496.png?v=1773958279&width=1946",
    "https://images.ctfassets.net/hjcv6wdwxsdz/monkey-shoulder.png",
    "https://kamenitza.bg/images/product.png",
    "https://nzliquor.online/cdn/shop/products/BombaySapphireLondonDry.jpg",
  ]) {
    assert.equal(isUnusableSource(url), false, `should keep ${url}`);
  }
});

test("a hostname that merely CONTAINS a blocked name is kept", () => {
  // Substring matching would kill a legitimate shop; the check is host-suffix.
  assert.equal(isUnusableSource("https://alamy.com.myshop.bg/bottle.jpg"), false);
  assert.equal(isUnusableSource("https://notalamy.com/bottle.jpg"), false);
  // …while a real subdomain of a blocked host is still blocked.
  assert.ok(isUnusableSource("https://c8.alamy.com/x.jpg"));
});

test("a malformed URL is not treated as unusable", () => {
  // Fail open here: fetchImageBytes is the real validator, and a parse failure
  // is not evidence of a watermark.
  assert.equal(isUnusableSource("not a url"), false);
});

test("our own CloudCart CDN images are rejected, other CloudCart shops are not", () => {
  // DrinkBring is store 15618; its photos already carry our badge.
  assert.equal(isUnusableSource("https://cdncloudcart.com/15618/products/images/123/uiski-chivas.png"), true);
  assert.equal(isUnusableSource("https://drinkbring.com/product/uiski-chivas"), true);
  // A competitor shop on the same CDN is a normal candidate.
  assert.equal(isUnusableSource("https://cdncloudcart.com/41234/products/images/9/chivas-regal-18.png"), false);
  assert.equal(isUnusableSource("https://cdncloudcart.com/156180/products/images/9/x.png"), false);
});
