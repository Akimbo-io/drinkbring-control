/**
 * Cover from a catalog product photo: the whole bottle shows (no crop), it is
 * sized by the bottle, not by the photo's white margins, and no second badge
 * is stamped (shop photos already carry one). No network, no AI.
 *
 * Run: npx tsx --test scripts/_product-cover.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeBlogCover } from "../src/lib/blog-cover";

/** A 900x900 shop-style photo: white square, a dark "bottle" 180 wide x 800 tall, off-centre. */
function shopPhoto(): Buffer {
  const c = createCanvas(900, 900);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900, 900);
  g.fillStyle = "#3a1f10";
  g.fillRect(520, 50, 180, 800);
  return c.toBuffer("image/png");
}

async function pixels(buf: Buffer) {
  const img = await loadImage(buf);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data;
  const dark = (x: number, y: number) => {
    const i = (Math.round(y) * img.width + Math.round(x)) * 4;
    return d[i] < 120 && d[i + 1] < 120 && d[i + 2] < 120;
  };
  return { w: img.width, h: img.height, dark };
}

test("product photo: whole bottle on the right, filling the height, no badge", async () => {
  const out = await composeBlogCover(shopPhoto(), "Тест", { productPhoto: true });
  const { w, h, dark } = await pixels(out);
  assert.equal(w, 1536);
  assert.equal(h, 1024);
  // Find the bottle's rows along the centre of the right zone.
  const cx = w * 0.74;
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < h; y++) {
    if (dark(cx, y)) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  assert.ok(top > 0 && bottom < h - 1, `bottle not cropped (rows ${top}-${bottom})`);
  assert.ok(bottom - top > h * 0.8, `bottle fills the height, sized by content not margins (${bottom - top}px)`);
  // Bottom-right corner, where the AI-cover badge goes, stays clean.
  assert.ok(!dark(w - 56 - 79, h - 56 - 79), "no second badge on a product-photo cover");
});

test("AI plate covers keep the full-bleed fill (unchanged path)", async () => {
  const out = await composeBlogCover(shopPhoto(), "Тест");
  const { dark } = await pixels(out);
  // Cover-fit scales the 900 square to 1536 wide: the bottle's top and bottom are cropped off.
  assert.ok(dark(1536 * (610 / 900), 2), "full-bleed: bottle reaches the top edge");
});
