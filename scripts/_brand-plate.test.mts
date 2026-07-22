/**
 * The Марка plate is ALWAYS white, and a logo that can't live on white is
 * refused so the AI path draws it instead.
 *
 * The bug: Tagaro's "logo" was a photo of a white label card on a black
 * background. analyzeLogo matched the plate to the file's dominant colour, so
 * the slide shipped as a small white box marooned on a black square, while the
 * product next to it in the catalog was on white. Consistency across the set
 * matters more than salvaging one scraped file.
 *
 * Run: npx tsx --test scripts/_brand-plate.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeBrandSlide } from "../src/lib/brand-logo";

/**
 * The Tagaro shape: a white margin around a DARK CARD holding a white label.
 * The margin is what makes this nasty — it trims off, so the card survives as
 * the crop, and the old rule matched the plate to it.
 */
function labelOnDarkCard(): Buffer {
  const c = createCanvas(600, 600);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 600, 600);
  ctx.fillStyle = "#0d0d0f";
  ctx.fillRect(60, 60, 480, 480);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(160, 240, 280, 120);
  ctx.fillStyle = "#b08d43";
  ctx.fillRect(200, 285, 200, 30);
  return c.toBuffer("image/png");
}

/** Transparent wordmark in dark ink — the case tier 1 exists for. */
function darkInkOnTransparent(): Buffer {
  const c = createCanvas(600, 300);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#1b2a63";
  ctx.fillRect(90, 110, 420, 80);
  return c.toBuffer("image/png");
}

/** Transparent wordmark in WHITE ink — drawn for a dark plate, invisible on ours. */
function lightInkOnTransparent(): Buffer {
  const c = createCanvas(600, 300);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#f4f4f2";
  ctx.fillRect(90, 110, 420, 80);
  return c.toBuffer("image/png");
}

/** Flattened export: a mark on its own opaque white background. Not a logo file. */
function inkOnWhite(): Buffer {
  const c = createCanvas(600, 300);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 600, 300);
  ctx.fillStyle = "#2a2a2a";
  ctx.fillRect(150, 120, 300, 60);
  return c.toBuffer("image/png");
}

test("a label photo on a dark card is refused, not shipped as a black slide", async () => {
  await assert.rejects(() => composeBrandSlide(labelOnDarkCard()));
});

test("a white-ink wordmark is refused rather than rendered invisible", async () => {
  await assert.rejects(() => composeBrandSlide(lightInkOnTransparent()));
});

test("a dark transparent wordmark still composes", async () => {
  const out = await composeBrandSlide(darkInkOnTransparent());
  assert.ok(out && out.length > 0);
});

test("an opaque file is refused even on white — a real logo has alpha", async () => {
  await assert.rejects(() => composeBrandSlide(inkOnWhite()));
});

test("the plate is white everywhere the mark is not", async () => {
  const img = await loadImage(await composeBrandSlide(darkInkOnTransparent()));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);

  // Every corner is plate, never mark: the fit caps leave >=11% margin a side.
  for (const [x, y] of [[4, 4], [img.width - 5, 4], [4, img.height - 5], [img.width - 5, img.height - 5]]) {
    const i = (y * img.width + x) * 4;
    assert.deepEqual(
      [data[i], data[i + 1], data[i + 2]],
      [255, 255, 255],
      `corner ${x},${y} is not white`,
    );
  }
});
