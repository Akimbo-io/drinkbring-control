/**
 * Where does a bottle actually end?
 *
 * Sources that reach the studio composer are a white-background (or cutout)
 * product shot, but very often NOT a clean one: shop photos, drinkbring.com's
 * own included, carry a baked-in reflection under the bottle, and a lot of
 * distributor shots carry a soft cast shadow. Left in, that tail is treated as
 * bottle: the crop grows downward, the bottle is stood on the BOTTOM of the old
 * reflection, and the studio's own mirror and contact shadow land in mid-air
 * below the real glass base. That is the "shadow is not attached" complaint.
 *
 * This module finds the true base line in three steps:
 *   1. scan       — drop the faint shadow puddle under the last solid row
 *                    (guarded so a pale frosted base is never amputated);
 *   2. tail       — drop a SHORT and VERY pale tail under the last solid rows
 *                    (a cast shadow, or a white bottle's reflection on white,
 *                    which is too faint to correlate but is still there);
 *   3. reflection — look for a mirror axis in the lower part of what is left:
 *                    every informative row below the axis has a faded twin at
 *                    the mirrored position above it, and the mirrored part is
 *                    shorter than the bottle.
 *
 * Pure pixel arithmetic over an ImageData buffer, no I/O, so it can be unit
 * tested and driven from a diagnostic script.
 */

export type BBox = { minX: number; maxX: number; minY: number; maxY: number };

export type BaseDetect = {
  baseY: number;
  method: "scan" | "reflection" | "tail";
  /** per-row count of clearly-non-white pixels (lum < 235) over the box columns */
  solidCnt: Int32Array;
  /** per-row count of "is content" pixels (same test as the bounding box) */
  presCnt: Int32Array;
  /** widest presence row = the bottle's body width in pixels */
  bodyW: number;
  span: number;
  score?: number;
};

const SCAN_MIN = 0.12; // a row is "solid bottle" when this share of the span is non-white
const FROSTED_GUARD = 0.18; // scan may not trim more than this share of the object height
const REFLECT_MIN_SCORE = 0.6;
const REFLECT_MAX_LEN = 0.6; // mirrored part is at most this share of the bottle above it
const REFLECT_MIN_FADE = 4; // mirrored rows must be this much lighter (0..255) than the originals
const TAIL_MAX = 0.1; // a pale tail longer than this share of the object is glass, keep it
const TAIL_MAX_SOLID = 0.25; // ...and so is a tail that keeps more than this share of its rows solid

export function detectBaseLine(
  d: Uint8ClampedArray,
  w: number,
  box: BBox,
  dbg?: (s: string) => void,
): BaseDetect {
  const { minX, maxX, minY, maxY } = box;
  const span = maxX - minX + 1;
  const objH = maxY - minY + 1;

  /** Luminance of one row over the box columns, alpha blended toward white so a
   *  cutout and a white-bg JPEG read the same way. */
  const rowLum = (y: number): Float32Array => {
    const out = new Float32Array(span);
    for (let x = minX; x <= maxX; x++) {
      const i = (y * w + x) * 4;
      const a = d[i + 3] / 255;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      out[x - minX] = lum * a + 255 * (1 - a);
    }
    return out;
  };
  const rows = new Map<number, Float32Array>();
  const row = (y: number) => { let r = rows.get(y); if (!r) { r = rowLum(y); rows.set(y, r); } return r; };

  const solidCnt = new Int32Array(maxY + 2), presCnt = new Int32Array(maxY + 2);
  for (let y = minY; y <= maxY; y++) {
    const r = row(y);
    let sc = 0, pc = 0;
    for (let x = minX; x <= maxX; x++) {
      const k = x - minX;
      if (r[k] < 235) sc++;
      const i = (y * w + x) * 4;
      if (d[i + 3] < 24) continue;
      const chroma = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
      if (r[k] < 248 || chroma > 12) pc++;
    }
    solidCnt[y] = sc; presCnt[y] = pc;
  }
  let bodyW = 0;
  for (let y = minY; y <= maxY; y++) if (presCnt[y] > bodyW) bodyW = presCnt[y];

  // 1. scan: lowest row that is still solid bottle, not the faint puddle below
  let baseY = maxY;
  for (let y = maxY; y >= minY; y--) if (solidCnt[y] >= SCAN_MIN * span) { baseY = y; break; }
  // frosted / clear guard: a pale lower body is glass, not shadow — keep it
  if (maxY - baseY > objH * FROSTED_GUARD) baseY = maxY;
  const base: BaseDetect = { baseY, method: "scan", solidCnt, presCnt, bodyW, span };

  // 2. short, very pale tail under the last solid rows (a cast shadow, or a
  //    white bottle's reflection on white: too faint to correlate, still there)
  let lastSolid = -1;
  for (let y = baseY; y > minY; y--) {
    if (solidCnt[y] >= 0.5 * bodyW && solidCnt[y - 1] >= 0.5 * bodyW) { lastSolid = y; break; }
  }
  if (lastSolid > 0) {
    const tail = baseY - lastSolid;
    let tailSolid = 0;
    for (let y = lastSolid + 1; y <= baseY; y++) tailSolid += solidCnt[y];
    const ratio = tail > 0 ? tailSolid / tail / bodyW : 1;
    dbg?.(`tail: ${tail}px (${(100 * tail / objH).toFixed(1)}%) below lastSolid=${lastSolid}, solid ratio ${ratio.toFixed(2)}`);
    if (tail > 0 && tail <= objH * TAIL_MAX && ratio <= TAIL_MAX_SOLID) {
      baseY = lastSolid;
      base.baseY = baseY;
      base.method = "tail";
    }
  }

  // 3. reflection axis (on what is left)
  const K = Math.max(6, Math.round(objH * 0.05));
  // Correlate over the bottle's OWN columns: a cast shadow or a wide plinth
  // widens the box with white margins, and a shared white margin makes any two
  // rows correlate. Core columns = present in at least 30% of the object's rows.
  const colPres = new Int32Array(span);
  for (let y = minY; y <= baseY; y++) {
    const r = row(y);
    for (let x = minX; x <= maxX; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 24) continue;
      const chroma = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
      if (r[x - minX] < 248 || chroma > 12) colPres[x - minX]++;
    }
  }
  const need = 0.3 * (baseY - minY + 1);
  let c0 = 0, c1 = span - 1;
  while (c0 < c1 && colPres[c0] < need) c0++;
  while (c1 > c0 && colPres[c1] < need) c1--;
  const core = c1 - c0 + 1;
  const coreCache = new Map<number, Float32Array>();
  const coreRow = (y: number) => { let r = coreCache.get(y); if (!r) { r = row(y).subarray(c0, c1 + 1); coreCache.set(y, r); } return r; };
  const stats = (r: Float32Array) => {
    let m = 0; for (let q = 0; q < core; q++) m += r[q]; m /= core;
    let v = 0; for (let q = 0; q < core; q++) { const t = r[q] - m; v += t * t; }
    return { mean: m, var: v };
  };
  const corr = (a: Float32Array, b: Float32Array): number => {
    const sa = stats(a), sb = stats(b);
    if (sa.var === 0 || sb.var === 0) return 0;
    let sab = 0;
    for (let q = 0; q < core; q++) sab += (a[q] - sa.mean) * (b[q] - sb.mean);
    return sab / Math.sqrt(sa.var * sb.var);
  };
  // A row is INFORMATIVE when it has contrast AND differs from the rows a few
  // pixels above AND below it. Text edges, a base edge and their mirrored
  // copies qualify; a uniform frosted or plain-glass body (same edge shading
  // in every row) does not, and would otherwise mirror "perfectly" about any
  // line. Both neighbours matter: the first plain row under a label differs
  // from the label but not from the body below it, and it is body.
  const infoCache = new Map<number, boolean>();
  const informative = (y: number): boolean => {
    let v = infoCache.get(y);
    if (v !== undefined) return v;
    const r = coreRow(y);
    const s = stats(r);
    if (s.var < 16 * core) v = false; // std < 4
    else {
      const up = y - 8 >= minY ? corr(r, coreRow(y - 8)) : 0;
      // neighbours are taken inside the object only: what lies under the base
      // line (a dropped puddle) is not bottle and must not vouch for a row
      const down = y + 8 <= baseY ? corr(r, coreRow(y + 8)) : 0;
      v = up < 0.85 && down < 0.85;
    }
    infoCache.set(y, v);
    return v;
  };
  // For a candidate axis, EVERYTHING below it must be explained by the mirror:
  // every informative row under the axis needs a look-alike at the mirrored
  // position above it (±2 rows, shop reflections are often slightly squashed).
  // A locally symmetric label passes a windowed test but fails this one, because
  // the real text and base edge further down have no counterpart above.
  const mirrorMatch = (yb: number, ya: number): { c: number; fade: number } => {
    let best = -1, fade = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const yy = ya + dy;
      if (yy < minY || yy >= yb) continue;
      const c = corr(coreRow(yb), coreRow(yy));
      if (c > best) { best = c; fade = stats(coreRow(yb)).mean - stats(coreRow(yy)).mean; }
    }
    return { c: best, fade };
  };
  const passing: Array<{ y: number; cover: number; score: number }> = [];
  let seenY = -1, seenScore = 0;
  const from = Math.max(minY + K, Math.round(minY + objH * 0.45));
  const to = baseY - 4;
  for (let y = from; y <= to; y++) {
    // must sit on real bottle and have something below it (presence, not
    // "solid": a frosted base is pale but it is there)
    if (presCnt[y] < 0.4 * bodyW || presCnt[y + 1] < 0.2 * bodyW) continue;
    const below = baseY - y, above = y - minY;
    if (below > above * REFLECT_MAX_LEN || below < objH * 0.02) continue;
    let inf = 0, matched = 0, sum = 0, fadeSum = 0;
    // start 3 rows out: a horizontal band straddling the axis mirrors itself
    for (let k = 3; k <= below; k++) {
      if (!informative(y + k)) continue;
      inf++;
      const { c, fade } = mirrorMatch(y + k, y - k);
      if (c >= 0.6) { matched++; sum += c; fadeSum += fade; }
    }
    if (inf < 5) continue;
    const cover = matched / inf;
    const score = matched ? sum / matched : 0;
    // a reflection is a FADED copy: the matched rows must be clearly lighter
    // than their partners (a label that happens to repeat itself is not)
    if (matched && fadeSum / matched < 8) continue;
    if (cover * score > seenScore) { seenScore = cover * score; seenY = y; }
    if (cover < 0.7 || score < REFLECT_MIN_SCORE) continue;
    let lumAbove = 0, lumBelow = 0, m = 0;
    const reach = Math.min(K, below);
    for (let k = 1; k <= reach; k++) {
      const ra = coreRow(y - k), rb = coreRow(y + k);
      for (let q = 0; q < core; q++) { lumAbove += ra[q]; lumBelow += rb[q]; m++; }
    }
    if (lumBelow < lumAbove + REFLECT_MIN_FADE * m) continue;
    passing.push({ y, cover, score });
    dbg?.(`  candidate y=${y} inf=${inf} matched=${matched} cover=${cover.toFixed(2)} score=${score.toFixed(2)} fade=${(fadeSum / Math.max(1, matched)).toFixed(1)} below=${below}`);
  }
  // The real base explains everything under it (cover ~1). Axes further down
  // sit inside the reflection and mirror a fragment of it, so they pass too:
  // among the best-covered candidates take the TOPMOST. Axes further up only
  // ever explain part of what is under them.
  let bestY = -1, bestScore = 0, bestCover = 0;
  if (passing.length) {
    const maxCover = Math.max(...passing.map((c) => c.cover));
    const pick = passing.find((c) => c.cover >= maxCover - 0.05)!;
    bestY = pick.y; bestScore = pick.score; bestCover = pick.cover;
  }
  if (bestY > 0) {
    dbg?.(`reflection: cut at y=${bestY} cover=${bestCover.toFixed(2)} score=${bestScore.toFixed(3)} (scan baseY=${baseY}, box ${minY}..${maxY})`);
    return { ...base, baseY: bestY, method: "reflection", score: bestScore };
  }
  dbg?.(`reflection: none (best raw y=${seenY} score=${seenScore.toFixed(3)}), scan baseY=${baseY}, box ${minY}..${maxY}`);

  return base;
}
