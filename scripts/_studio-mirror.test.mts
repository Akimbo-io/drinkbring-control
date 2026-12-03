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

/** A hard-edged "bottle" on white: a dark block, 70% as tall as its frame.
 *  `frameH` varies the source's aspect ratio, which is exactly what the guides
 *  have to absorb. */
function syntheticBottle(frameH = 600): Buffer {
  const W = 400;
  const c = createCanvas(W, frameH);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, frameH);
  ctx.fillStyle = "#20402a";
  const bh = Math.round(frameH * 0.7);
  ctx.fillRect(150, Math.round(frameH * 0.133), 100, bh);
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
 * House-style guides, measured off DrinkBring's own shop photography. The
 * designer rules two horizontal lines on the canvas and stands every product on
 * them (visible in the shop's screen recording), which is what makes the
 * catalogue read as a set. Confirmed on two live images of different aspect
 * ratios — Monkey Shoulder 475x720 and Le Contesse 900x900 — where the bottle
 * lands within 1% of the same lines on both.
 * CATALOG_STUDIO_TOP / CATALOG_STUDIO_BASE.
 */
const TOP = 0.08;
const BASE = 0.89;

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
  return { top, base, inkBottom, height: base - top + 1, reflection: inkBottom - base, size: img.height };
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

test("the bottle stands on the guides, whatever its aspect ratio", async () => {
  // A normal bottle and a stubby one. Both must put their BASE on the same line;
  // that is the whole point of the guides, and it is what a centred-stack layout
  // could never do — there the position moved with the product's proportions.
  for (const [label, srcH] of [["tall", 1600], ["short", 900]] as const) {
    const out = await composeCleanStudio(syntheticBottle(srcH));
    assert.ok(out, `${label}: should compose a slide`);
    // The canvas grows with a high-res source (STUDIO_MAX_PX, up to 2000 px), so
    // the guides are fractions of the REAL output size, not of the old fixed 1254.
    const { top, base, size } = await metrics(out);

    const expectedBase = Math.round(size * BASE);
    assert.ok(
      Math.abs(base - expectedBase) <= 4,
      `${label}: base should sit on the guide at y≈${expectedBase}, got ${base}`,
    );
    // The top guide only binds when height is the limiting dimension. A product
    // wide enough to be width-clamped legitimately falls short of it, so assert
    // it never OVERSHOOTS — the frame must not be burst.
    assert.ok(
      top >= Math.round(size * TOP) - 4,
      `${label}: top should not rise above the guide at y≈${Math.round(size * TOP)}, got ${top}`,
    );
  }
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

test("the mirror's length is set by the bottle, not by the leftover canvas", async () => {
  // Two bugs this pins. First: the product was centred and the reflection took
  // whatever white space was left over, so its length rode on the bottle's aspect
  // ratio. Second, subtler: the decay ran over the DRAWN length, so squeezing the
  // space made the mirror steeper instead of shorter and it died a few pixels
  // below the base.
  //
  // The target comes off the shop's own Le Contesse image: its reflection is
  // still faintly inked ~10% of the bottle's height below the contact line, and
  // gone by ~11%. Ours has to land there from any source shape.
  for (const frameH of [600, 900, 1400]) {
    const out = await composeCleanStudio(syntheticBottle(frameH));
    assert.ok(out, `${frameH}px source should compose`);
    const { height, reflection } = await metrics(out);
    const ratio = reflection / height;
    assert.ok(
      ratio > 0.07 && ratio < 0.14,
      `${frameH}px source: reflection is ${(ratio * 100).toFixed(1)}% of the bottle, want ~10%`,
    );
  }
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

test("a baked-in ground shadow is trimmed, not treated as part of the bottle", async () => {
  // Frina, on the Le Contesse Prosecco: "theres like 2 shadows some gap".
  // Stock photos routinely stand the bottle on white with a soft cast shadow
  // under it. Grey is not near-white, so the border flood cannot reach it and it
  // survived as part of the product — which put the bounding box, the base guide
  // and the mirror axis 62 source px (measured) below the bottle's real contact
  // point. The slide then showed the original shadow, a white gap, and a
  // detached reflection of both.
  const W = 400;
  const H = 900;
  const BASE_Y = 700;
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#20402a";
  ctx.fillRect(150, 100, 100, BASE_Y - 100);
  // 60px of soft cast shadow fading grey → white, exactly what the flood leaves.
  for (let k = 1; k <= 60; k++) {
    const lum = Math.round(140 + (229 - 140) * (k / 60));
    ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
    ctx.fillRect(150 - Math.round(k / 3), BASE_Y + k - 1, 100 + 2 * Math.round(k / 3), 1);
  }

  const out = await composeCleanStudio(c.toBuffer("image/png"));
  assert.ok(out, "should compose");
  const m = await metrics(out!);

  // The bottle's own base stands on the guide — not the shadow's bottom, which
  // would push the glass a shadow's worth higher up the frame.
  const guide = Math.round(SIZE * BASE);
  assert.ok(
    Math.abs(m.base - guide) <= 6,
    `base at ${m.base}, guide at ${guide} — the shadow is still being measured as product`,
  );
  // And one reflection butting against it, not a gap plus a second shadow.
  const runs = await inkRuns(out!);
  const gap = runs.length > 1 ? runs[1][0] - runs[0][1] - 1 : 0;
  assert.ok(gap <= 1, `reflection detached from the base by ${gap}px`);
});

test("a CURVED base stays flush in every column, not just the lowest one", async () => {
  // Frina, twice: "no gap". A bottle is shot slightly from above, so its base is
  // an ellipse — the front sits lower in the frame than the sides. Flip an object
  // like that about one shared line and every column ending higher than that line
  // has its reflection pushed down by TWICE the difference, opening a white
  // crescent under the sides of the base.
  //
  // The probe is a block with a 40px-deep elliptical base, checked right across
  // its width rather than down the middle: the middle column is flush under any
  // scheme, which is exactly how a single-axis flip passed review before.
  const W = 400;
  const H = 1200;
  const BASE = 1000;
  const DEPTH = 40;
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#21402b";
  for (let x = 60; x < 340; x++) {
    const t = (x - 200) / 140; // -1 at the edges, 0 in the middle
    const bottom = BASE - Math.round(DEPTH * t * t);
    ctx.fillRect(x, 120, 1, bottom - 120);
  }

  const out = await composeCleanStudio(c.toBuffer("image/png"));
  assert.ok(out, "should compose");
  const img = await loadImage(out!);

  // The object's own x-span, read off a row halfway up it — probing by frame
  // fraction instead walks into the DrinkBring badge, which is two ink runs with
  // a real gap between them and has nothing to do with the mirror.
  const cv = createCanvas(img.width, img.height);
  const cvx = cv.getContext("2d");
  cvx.drawImage(img, 0, 0);
  const mid = cvx.getImageData(0, Math.round(img.height * 0.5), img.width, 1).data;
  let x0 = -1, x1 = -1;
  for (let x = 0; x < img.width; x++) {
    if (255 - Math.min(mid[x * 4], mid[x * 4 + 1], mid[x * 4 + 2]) > 6) {
      if (x0 < 0) x0 = x;
      x1 = x;
    }
  }
  assert.ok(x1 - x0 > 100, `could not find the object (${x0}..${x1})`);

  // Every eighth column across the object: the reflection has to start within a
  // pixel of where that column's own ink stops.
  let worst = { x: -1, gap: 0 };
  for (let x = x0 + 3; x <= x1 - 3; x += 8) {
    const runs = await inkRuns(out!, x);
    if (runs.length < 2) continue;
    const gap = runs[1][0] - runs[0][1] - 1;
    if (gap > worst.gap) worst = { x, gap };
  }
  assert.ok(
    worst.gap <= 2,
    `white crescent under the base: ${worst.gap}px at x=${worst.x}`,
  );
});
