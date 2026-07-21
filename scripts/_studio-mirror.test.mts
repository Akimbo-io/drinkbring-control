/**
 * The studio slide's two hard-won invariants, both of which regressed once:
 *
 *  1. The mirror is ADDITIVE — the product keeps the pre-mirror geometry
 *     (fit inside 84% of the frame, centred). Two passes shrank or shifted it.
 *  2. The mirror BUTTS against the base — no white sliver between the product
 *     and its reflection.
 *
 * Run: npx tsx --test scripts/_studio-mirror.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { composeCleanStudio } from "../src/lib/catalog-images";

const SIZE = 1254;

/** A hard-edged "bottle" on white: 100x420 dark block in a 400x600 frame. */
function syntheticBottle(): Buffer {
  const c = createCanvas(400, 600);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 400, 600);
  ctx.fillStyle = "#20402a";
  ctx.fillRect(150, 80, 100, 420);
  return c.toBuffer("image/png");
}

/** Vertical runs of visibly-inked rows down the centre column of the output. */
async function inkRuns(png: Buffer): Promise<Array<[number, number]>> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  const x = Math.floor(img.width / 2);
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let y = 0; y < img.height; y++) {
    const i = (y * img.width + x) * 4;
    const ink = 255 - Math.min(data[i], data[i + 1], data[i + 2]) > 6;
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) { runs.push([start, y - 1]); start = -1; }
  }
  if (start >= 0) runs.push([start, img.height - 1]);
  return runs;
}

test("product keeps the pre-mirror geometry: 84% of the frame, centred", async () => {
  const out = await composeCleanStudio(syntheticBottle());
  assert.ok(out, "should compose a slide");
  const runs = await inkRuns(out);
  assert.ok(runs.length > 0, "expected ink in the centre column");

  const productTop = runs[0][0];
  const expectedH = Math.round(SIZE * 0.84);
  const expectedTop = Math.round((SIZE - expectedH) / 2);
  assert.ok(
    Math.abs(productTop - expectedTop) <= 2,
    `product should start at y≈${expectedTop} (84% box, centred), got ${productTop}`,
  );
});

test("mirror butts against the base — no white sliver at the seam", async () => {
  const out = await composeCleanStudio(syntheticBottle());
  assert.ok(out);
  const runs = await inkRuns(out);
  // Product and reflection must read as ONE continuous run. A separate run below
  // means the reflection detached from the base — the gap bug.
  const gap = runs.length > 1 ? runs[1][0] - runs[0][1] - 1 : 0;
  assert.ok(gap <= 1, `expected the mirror flush to the base, found a ${gap}px gap`);
});

test("the mirror actually exists and sits below the product", async () => {
  const out = await composeCleanStudio(syntheticBottle());
  assert.ok(out);
  const runs = await inkRuns(out);
  const inkBottom = runs[runs.length - 1][1];
  const productBottom = Math.round((SIZE - Math.round(SIZE * 0.84)) / 2) + Math.round(SIZE * 0.84);
  assert.ok(
    inkBottom > productBottom + 10,
    `expected reflection ink below the base (${productBottom}), ink ends at ${inkBottom}`,
  );
});

test("a source that is not on a light background is refused", async () => {
  const c = createCanvas(400, 600);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#334455"; // busy/coloured background — corners not white
  ctx.fillRect(0, 0, 400, 600);
  assert.equal(await composeCleanStudio(c.toBuffer("image/png")), null);
});
