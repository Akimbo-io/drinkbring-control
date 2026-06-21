/**
 * Strip non-essential ancillary chunks from a PNG so @napi-rs/canvas can decode it.
 *
 * GPT-4o / DALL·E images (the ones kie.ai and OpenAI return) embed a large C2PA
 * "content credentials" chunk (type `caBX`, ~25 KB) right after IHDR. The pinned
 * @napi-rs/canvas 1.0.0 PNG decoder rejects that chunk and — confusingly —
 * reports the failure as "Invalid SVG image". That made every badge composite on
 * an AI slide throw, so rehostImage fail-soft shipped the un-badged plate. The
 * stored PNGs are otherwise standard 8-bit RGB, so we just rebuild them keeping
 * only the chunks a decoder needs, dropping the metadata chunks that trip it.
 *
 * Fail-soft: anything that isn't a well-formed PNG (or any parse hiccup) returns
 * the input buffer unchanged — sanitising must never make a good image worse.
 */
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Chunks worth keeping. Everything else (caBX, eXIf, iTXt, tEXt, zTXt, iCCP, …)
// carries metadata, not pixels, and is what trips the old decoder.
const KEEP = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "sRGB",
  "cHRM",
  "bKGD",
  "pHYs",
]);

export function sanitizePngForCanvas(buf: Buffer): Buffer {
  try {
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) return buf;
    const parts: Buffer[] = [buf.subarray(0, 8)];
    let off = 8;
    let sawIhdr = false;
    let droppedAny = false;
    while (off + 12 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const end = off + 12 + len;
      if (len < 0 || end > buf.length) return buf; // malformed → leave untouched
      const type = buf.toString("ascii", off + 4, off + 8);
      if (type === "IHDR") sawIhdr = true;
      if (KEEP.has(type)) parts.push(buf.subarray(off, end));
      else droppedAny = true;
      off = end;
      if (type === "IEND") break;
    }
    if (!sawIhdr) return buf; // not a PNG layout we recognise
    if (!droppedAny) return buf; // nothing to strip → keep original bytes
    return Buffer.concat(parts);
  } catch {
    return buf;
  }
}
