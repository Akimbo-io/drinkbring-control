/**
 * studio-layout: wide products fill the frame, tall bottles keep today's guides,
 * the canvas grows with the source, and the logo stays pinned.
 *
 * Run: npx tsx --test scripts/_studio-layout.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import {
  placeSubject,
  studioCanvasSize,
  studioGeometry,
  wideness,
  STUDIO_MAX_PX,
  STUDIO_MIN_PX,
  WIDE_GEOMETRY,
} from "../src/lib/studio-layout";
import { composeStudioNoKey } from "../src/lib/studio-nokey";

const TALL = { maxW: 0.7, top: 0.16, base: 0.8 };

test("a tall bottle keeps exactly the tall guides and stands on the base line", () => {
  const geo = studioGeometry(TALL, 300, 900); // aspect 0.33
  assert.equal(geo.wide, 0);
  assert.equal(geo.maxW, TALL.maxW);
  assert.equal(geo.top, TALL.top);
  assert.equal(geo.base, TALL.base);
  const p = placeSubject(300, 900, 1254, geo);
  assert.ok(Math.abs(p.py + p.th - 1254 * TALL.base) < 1e-6, "contact line on the base guide");
});

test("a gift set (aspect >= ~0.85) gets the frame-filling geometry", () => {
  assert.equal(wideness(900, 800), 1);
  const geo = studioGeometry(TALL, 900, 800);
  assert.equal(geo.maxW, WIDE_GEOMETRY.maxW);
  const tallFit = placeSubject(900, 800, 1254, { ...TALL, settle: 1 });
  const wideFit = placeSubject(900, 800, 1254, geo);
  assert.ok(wideFit.tw > tallFit.tw * 1.2, `set should grow a lot (${tallFit.tw} -> ${wideFit.tw})`);
  assert.ok(wideFit.tw <= 1254 * WIDE_GEOMETRY.maxW + 1e-6);
  assert.ok(wideFit.py >= 1254 * WIDE_GEOMETRY.top - 1e-6);
  assert.ok(wideFit.py + wideFit.th <= 1254 * WIDE_GEOMETRY.base + 1e-6);
});

test("in-between aspects blend monotonically (no size jump at a threshold)", () => {
  let prev = -1;
  for (let a = 0.3; a <= 1.2; a += 0.02) {
    const t = wideness(a * 1000, 1000);
    assert.ok(t >= prev, `wideness must not drop at aspect ${a.toFixed(2)}`);
    prev = t;
  }
});

test("canvas grows with a sharp source and is clamped both ways", () => {
  const geo = studioGeometry(TALL, 300, 900);
  assert.equal(studioCanvasSize(250, 700, geo), STUDIO_MIN_PX); // small source: historical size
  assert.equal(studioCanvasSize(5000, 9000, geo), STUDIO_MAX_PX); // huge source: capped
  const mid = studioCanvasSize(600, 1100, geo);
  assert.ok(mid > STUDIO_MIN_PX && mid <= STUDIO_MAX_PX, `mid-size source -> ${mid}`);
});

test("composeStudioNoKey: a wide set fills the frame and the badge stays bottom-right", async () => {
  // A flat "gift box" 800x500 on white, inside a 1000x700 source.
  const c = createCanvas(1000, 700);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 1000, 700);
  ctx.fillStyle = "#8a4b2a"; ctx.fillRect(100, 100, 800, 500);
  const png = await composeStudioNoKey(c.toBuffer("image/png"));
  assert.ok(png, "composer returned an image");
  const { loadImage } = await import("@napi-rs/canvas");
  const im = await loadImage(png!);
  const S = im.width;
  const o = createCanvas(S, S).getContext("2d");
  o.drawImage(im, 0, 0);
  const row = o.getImageData(0, Math.round(S * 0.4), S, 1).data;
  let left = -1, right = -1;
  for (let x = 0; x < S; x++) {
    const i = x * 4;
    if (row[i] < 200) { if (left < 0) left = x; right = x; }
  }
  const frac = (right - left + 1) / S;
  assert.ok(frac > 0.85, `box should span most of the frame, got ${(frac * 100).toFixed(1)}%`);
  // Badge centre (bottom-right) is dark: the mark is there, over the product or not.
  const bx = Math.round(S * (1 - 0.074 - 0.268 / 2)), by = bx;
  const px = o.getImageData(bx, by, 1, 1).data;
  assert.ok(px[0] < 90 && px[1] < 90 && px[2] < 90, `badge centre should be dark, got ${px[0]},${px[1]},${px[2]}`);
});
