/**
 * JSON that comes back from a model writing long Bulgarian HTML-in-JSON
 * occasionally breaks in two known ways INSIDE string values:
 *   - literal control chars (raw newlines/tabs) — legal between tokens, fatal
 *     inside strings;
 *   - unescaped ASCII quotes (closing a Bulgarian „…“ pair with " instead of “),
 *     which terminates the string early.
 * `repairJsonStrings` walks the text tracking in-string state; a '"' inside a
 * string only counts as the terminator when the next non-whitespace char is
 * structural (, : } ] or end-of-text), otherwise it is content and gets escaped.
 *
 * Shared by the article generator (blog-generate) and the proofreader
 * (blog-polish), so both parse model output the same way.
 */
export function repairJsonStrings(s: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        let j = i + 1;
        while (j < chars.length && /\s/.test(chars[j])) j++;
        const next = j < chars.length ? chars[j] : "";
        if (next === "" || next === "," || next === ":" || next === "}" || next === "]") {
          inString = false;
          out += ch;
        } else {
          out += '\\"'; // content quote, not a terminator
        }
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += ch === "\n" ? "\\n" : ch === "\t" ? "\\t" : ch === "\r" ? "" : " ";
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

/**
 * Parse the first {...} object in a model reply, repairing the known string
 * faults on a second attempt. Throws with the breaking context on failure.
 */
export function extractJsonObject<T = unknown>(text: string): T {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error(`model response has no JSON object: ${text.slice(0, 160)}`);
  }
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice) as T;
  } catch {
    try {
      return JSON.parse(repairJsonStrings(slice)) as T;
    } catch (e2) {
      const m = /position (\d+)/.exec((e2 as Error).message);
      const pos = m ? Number(m[1]) : -1;
      const ctx = pos >= 0 ? slice.slice(Math.max(0, pos - 80), pos + 80) : slice.slice(0, 160);
      throw new Error(`model response is not JSON (${(e2 as Error).message.slice(0, 80)}): …${ctx}…`);
    }
  }
}
