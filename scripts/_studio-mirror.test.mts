/**
 * The studio slide's hard-won invariants:
 *
 *  1. The product and its reflection are fitted and centred as ONE stack, so the
 *     bottle lands at the house-style ~85% of the frame with its mirror below.
 *     This SUPERSEDES the old "the mirror is purely additive, geometry
 *     unchanged" rule (#54/#55), under which the mirror got whatever canvas was
 *     left over and its length depended on the bottle's aspect ratio.
 *  2. The mirror BUTTS against the base — no white sliver between the product
 *     and its reflection.
 *  3. The mirror gets its FULL length — never truncated by leftover canvas.
 *  4. A transparent-background cutout is a valid source (that is what the image
 *     search returns most of the time; rejecting it fell back to a paid AI
 *     render that has no mirror at all).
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

/** Vertical runs of visibly-inked rows down one column of the output. */
async function inkRuns(png: Buffer, atX?: number): Promise<Array<[number, number]>> {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  const x = atX ?? Math.floor(img.width / 2);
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

/**
 * House-style defaults, measured off DrinkBring's own shop photography:
 * bottle ~85% of the frame, a short strong contact reflection under it.
 * CATALOG_STUDIO_FIT / CATALOG_STUDIO_REFL_LEN.
 */
const FIT = 0.89;
const REFL_LEN = 0.08;

/**
 * Where the product really ends and the reflection begins, MEASURED off the
 * output (asserting against a formula is how the old tests passed on both the
 * broken and the fixed layout). The body is the darkest ink in the column; the
 * mirror is at most 65% of it, so the split is relative to the column's own
 * maximum — a fixed threshold would break the moment the opacity knob moves.
 */
async function metrics(png: Buffer) {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  const x = Math.floor(img.width / 2);
  const col: number[] = [];
  for (let y = 0; y < img.height; y++) {
    const i = (y * img.width + x) * 4;
    col.push((255 - Math.min(data[i], data[i + 1], data[i + 2])) / 255);
  }
  const bodyInk = 0.8 * Math.max(...col);
  let top = -1, base = -1, inkBottom = -1;
  col.forEach((strength, y) => {
    if (strength > 0.025) {
      if (top < 0) top = y;
      inkBottom = y;
    }
    if (strength > bodyInk) base = y;
  });
  return { top, base, inkBottom, height: base - top + 1, reflection: inkBottom - base };
}

/**
 * The column that contains the MOST pixels of colour `rgb` — i.e. straight
 * through the middle of that object. Densest, not bbox-centre: the DrinkBring
 * badge carries a few orange pixels of its own, and a bbox spanning object+badge
 * centres on the empty canvas between them.
 */
async function densestColumnOf(png: Buffer, rgb: readonly [number, number, number]) {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  const counts = new Int32Array(img.width);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (
        Math.abs(data[i] - rgb[0]) <= 16 &&
        Math.abs(data[i + 1] - rgb[1]) <= 16 &&
        Math.abs(data[i + 2] - rgb[2]) <= 16
      ) {
        counts[x]++;
      }
    }
  }
  let best = -1, bestCount = 0;
  for (let x = 0; x < counts.length; x++) {
    if (counts[x] > bestCount) { bestCount = counts[x]; best = x; }
  }
  return best;
}

test("bottle fills ~85% of the frame, mirror included, centred", async () => {
  const out = await composeCleanStudio(syntheticBottle());
  assert.ok(out, "should compose a slide");
  const { top, height } = await metrics(out);

  const stackH = Math.round(SIZE * FIT); // product AND its reflection
  const expectedTop = Math.round((SIZE - stackH) / 2);
  const expectedH = Math.round(stackH / (1 + REFL_LEN)); // the product's share
  assert.ok(
    Math.abs(top - expectedTop) <= 3,
    `stack should start at y≈${expectedTop} (${FIT * 100}% box, centred), got ${top}`,
  );
  assert.ok(
    Math.abs(height - expectedH) <= 4,
    `product should be ≈${expectedH}px so its mirror fits inside the stack, got ${height}`,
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

test("the mirror gets its full length, not the leftover canvas", async () => {
  // The bug this pins: the product was centred first and the reflection took
  // whatever white space happened to be left, instead of a reserved amount.
  const out = await composeCleanStudio(syntheticBottle());
  assert.ok(out);
  const { base, height, reflection } = await metrics(out);
  // The fade dies into white before its last row, so ~85% of it is measurable.
  const wanted = Math.round(height * REFL_LEN * 0.6);
  assert.ok(
    reflection >= wanted,
    `expected ≥${wanted}px of reflection under the base (y=${base}), measured ${reflection}px`,
  );
});

test("a transparent-background cutout is a valid source", async () => {
  // What the image search actually returns: a tight PNG cutout, no background,
  // product bleeding to all four edges. This used to be refused (corners read
  // 0,0,0) and fell through to a paid AI render with no mirror.
  // Cropped to the bottle with a 1px transparent margin, like the real thing
  // (measured on a live ref: 681x2266, alpha bbox x 12..659, corners α=0).
  const c = createCanvas(300, 900);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#20402a";
  ctx.fillRect(1, 1, 298, 897); // fills >98.5% of its frame: nothing to "remove"
  const out = await composeCleanStudio(c.toBuffer("image/png"));
  assert.ok(out, "a transparent cutout should compose, not fall back to AI");

  const runs = await inkRuns(out);
  const gap = runs.length > 1 ? runs[1][0] - runs[0][1] - 1 : 0;
  assert.ok(gap <= 1, `cutout: reflection detached from its base by ${gap}px`);
  const inkBottom = runs[runs.length - 1][1];
  assert.ok(inkBottom < SIZE - 1, "the fade must complete on-canvas, not run off the edge");
});

test("two objects with different base heights each reflect off their OWN base", async () => {
  // A "bottle" and a shorter, higher-sitting "gift tube" beside it. A single
  // global mirror line hung the tube's reflection 57–81px below the tube.
  const c = createCanvas(500, 600);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 500, 600);
  ctx.fillStyle = "#20402a";
  ctx.fillRect(100, 100, 80, 400); // bottle: base at y=500
  ctx.fillStyle = "#b8531f";
  ctx.fillRect(260, 60, 140, 400); // tube:   base at y=460 — 40px higher
  const out = await composeCleanStudio(c.toBuffer("image/png"));
  assert.ok(out, "should compose");

  // Sample a column through the middle of each object, LOCATED BY ITS COLOUR in
  // output space — mapping source x → output x by hand assumes a layout and
  // silently samples empty canvas the moment the layout changes.
  for (const [label, rgb] of [
    ["bottle", [0x20, 0x40, 0x2a]],
    ["tube", [0xb8, 0x53, 0x1f]],
  ] as const) {
    const outX = await densestColumnOf(out, rgb);
    assert.ok(outX >= 0, `${label}: not found in the output`);
    const runs = await inkRuns(out, outX);
    assert.ok(runs.length > 0, `${label}: expected ink`);
    const gap = runs.length > 1 ? runs[1][0] - runs[0][1] - 1 : 0;
    assert.ok(gap <= 1, `${label}: reflection detached from its base by ${gap}px`);
  }
});

test("a source that is not on a light background is refused", async () => {
  const c = createCanvas(400, 600);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#334455"; // busy/coloured background — corners not white
  ctx.fillRect(0, 0, 400, 600);
  assert.equal(await composeCleanStudio(c.toBuffer("image/png")), null);
});
