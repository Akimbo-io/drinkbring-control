/**
 * A logo saved on a transparency checkerboard is a GOOD logo with the wrong
 * background, not a bad logo.
 *
 * Bombay Sapphire's official wordmark comes back as flat RGB with the checker
 * squares baked in as pixels. Rejecting it outright sent the product to the paid
 * gpt-image-2 tier for nothing.
 *
 * Run: npx tsx --test scripts/_checkerboard.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeBrandSlide } from "../src/lib/brand-logo";

/** Dark ink on the classic two-tone checker, flattened to opaque RGB. */
function checkerLogo(): Buffer {
  const W = 600, H = 300, CELL = 15;
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  for (let y = 0; y < H; y += CELL) {
    for (let x = 0; x < W; x += CELL) {
      ctx.fillStyle = ((x / CELL + y / CELL) % 2 === 0) ? "#ffffff" : "#cccccc";
      ctx.fillRect(x, y, CELL, CELL);
    }
  }
  // A wordmark with an enclosed counter — the case a border flood cannot reach.
  ctx.fillStyle = "#1b2a63";
  ctx.fillRect(120, 110, 360, 80);
  ctx.fillStyle = "#ffffff";
  ctx.clearRect(0, 0, 0, 0);
  ctx.fillStyle = "#1b2a63";
  ctx.fillRect(200, 130, 40, 40); // solid block; the hole is punched below
  const img = ctx.getImageData(210, 140, 20, 20);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 204; img.data[i + 1] = 204; img.data[i + 2] = 204; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 210, 140); // checker-toned counter INSIDE the ink
  return c.toBuffer("image/png");
}

test("a checkerboard-backed logo composes instead of being thrown away", async () => {
  const out = await composeBrandSlide(checkerLogo());
  assert.ok(out && out.length > 0);
});

test("no checker tone survives, including inside an enclosed counter", async () => {
  const img = await loadImage(await composeBrandSlide(checkerLogo()));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);

  // #cccccc is the checker's grey. On the composed slide it must be gone: the
  // plate is white and the mark is navy.
  let grey = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (Math.abs(r - 204) <= 12 && Math.abs(g - 204) <= 12 && Math.abs(b - 204) <= 12) grey++;
  }
  const share = grey / (img.width * img.height);
  assert.ok(share < 0.005, `checker grey still covers ${(share * 100).toFixed(1)}% of the slide`);
});

test("the ink survives — this must not just erase everything", async () => {
  const img = await loadImage(await composeBrandSlide(checkerLogo()));
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  let ink = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 120) ink++;
  }
  assert.ok(ink > 5000, `only ${ink} ink pixels left — the mark was keyed away`);
});
