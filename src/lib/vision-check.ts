/**
 * Cheap yes/no vision check with a provider fallback.
 *
 * Used by the product-photo relevance gate (image-search.ts) and the brand-logo
 * gate (brand-logo.ts). OpenAI gpt-4o-mini is tried first when OPENAI_API_KEY is
 * set; if it fails with an account/HTTP problem (401/402/403/429/5xx) or a
 * network error, the same question goes to Claude (PHOTO_CHECK_MODEL, default
 * claude-haiku-4-5). With only ANTHROPIC_API_KEY set, Claude is used directly.
 *
 * Once OpenAI answers 401 (bad key) or 429 (out of credit / rate-limited), that
 * key is skipped for the rest of the process, so a search over many candidates
 * does not pay a failing round-trip per candidate.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { AnthropicHttpError, callClaude, type ClaudeImageMediaType } from "@/lib/anthropic";

export type VisionProvider = "openai" | "claude";

/** Why one provider gave no verdict. `status` is the HTTP status when there was one. */
export type VisionFailure = {
  provider: VisionProvider;
  kind: "http" | "network" | "unparseable" | "unsupported_image" | "not_configured";
  status?: number;
  detail?: string;
};

export type VisionYesNo = {
  /** true = "yes", false = "no", null = no usable verdict from any provider. */
  verdict: boolean | null;
  /** A provider replied (even if the reply was neither yes nor no). */
  answered: boolean;
  provider?: VisionProvider;
  /** Text of the reply, lowercased and trimmed ("" when nobody answered). */
  answer: string;
  failures: VisionFailure[];
};

export const PHOTO_CHECK_DEFAULT_MODEL = "claude-haiku-4-5";
/** Long side of the image sent to Claude. Keeps a check at a few hundred input tokens. */
const CLAUDE_MAX_SIDE = 512;
const CLAUDE_SYSTEM =
  "You check candidate images for an online drinks shop. Follow the user's criteria exactly and reply with only one word: yes or no.";

/** OpenAI key that answered 401/429 in this process, and how; skipped from then
 *  on. Keyed by the key itself, so a rotated key is tried again. */
let deadOpenAi: { key: string; status: number; detail: string } | null = null;

/** Test hook: forget the "OpenAI is out of credit" memory. */
export function resetVisionCheckState(): void {
  deadOpenAi = null;
}

/** True when at least one provider is configured (the gate "exists"). */
export function visionCheckConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
}

function parseYesNo(raw: string): boolean | null {
  const ans = raw.trim().toLowerCase();
  if (ans.startsWith("y")) return true;
  if (ans.startsWith("n")) return false;
  return null;
}

/** HTTP statuses after which the other provider is worth a try. */
function shouldFallBack(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 429 || status >= 500;
}

async function askOpenAi(
  apiKey: string,
  prompt: string,
  buf: Buffer,
  contentType: string,
): Promise<{ answer: string } | { failure: VisionFailure }> {
  const dataUrl = `data:${contentType};base64,${buf.toString("base64")}`;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        max_tokens: 3,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 200);
      if (res.status === 401 || res.status === 429) deadOpenAi = { key: apiKey, status: res.status, detail: body };
      return { failure: { provider: "openai", kind: "http", status: res.status, detail: body } };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return { answer: (data?.choices?.[0]?.message?.content ?? "").trim().toLowerCase() };
  } catch (e) {
    return { failure: { provider: "openai", kind: "network", detail: (e as Error).message } };
  }
}

const CLAUDE_MEDIA: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Downscale to CLAUDE_MAX_SIDE (PNG keeps transparency, which matters for
 *  logos). Falls back to the original bytes when the canvas cannot decode them
 *  but the API can still read the format. */
async function claudeImage(
  buf: Buffer,
  contentType: string,
): Promise<{ mediaType: ClaudeImageMediaType; data: string } | null> {
  try {
    const img = await loadImage(buf);
    const scale = Math.min(1, CLAUDE_MAX_SIDE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const c = createCanvas(w, h);
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    return { mediaType: "image/png", data: c.toBuffer("image/png").toString("base64") };
  } catch {
    const ct = contentType.split(";")[0].trim().toLowerCase();
    if (!CLAUDE_MEDIA.has(ct)) return null;
    return { mediaType: ct as ClaudeImageMediaType, data: buf.toString("base64") };
  }
}

async function askClaude(
  prompt: string,
  buf: Buffer,
  contentType: string,
): Promise<{ answer: string } | { failure: VisionFailure }> {
  const image = await claudeImage(buf, contentType);
  if (!image) return { failure: { provider: "claude", kind: "unsupported_image", detail: contentType } };
  try {
    const text = await callClaude({
      system: CLAUDE_SYSTEM,
      user: prompt,
      images: [image],
      model: process.env.PHOTO_CHECK_MODEL || PHOTO_CHECK_DEFAULT_MODEL,
      maxTokens: 16,
    });
    return { answer: text.trim().toLowerCase() };
  } catch (e) {
    if (e instanceof AnthropicHttpError) {
      return { failure: { provider: "claude", kind: "http", status: e.status, detail: e.body.slice(0, 200) } };
    }
    const msg = (e as Error).message ?? "";
    // callClaude throws plain Errors for refusal / empty content: Claude did
    // answer, just not with yes/no.
    if (/refusal|empty content|max_tokens/i.test(msg)) {
      return { failure: { provider: "claude", kind: "unparseable", detail: msg } };
    }
    return { failure: { provider: "claude", kind: "network", detail: msg } };
  }
}

/**
 * Ask a yes/no question about one image. `label` only prefixes log lines.
 * OpenAI first (if keyed and not known dead), Claude when OpenAI is missing or
 * failed for an HTTP/network reason. An unparseable OpenAI reply is final (the
 * model did look at the image), matching the old single-provider behaviour.
 */
export async function askVisionYesNo(opts: {
  prompt: string;
  buf: Buffer;
  contentType: string;
  label: string;
}): Promise<VisionYesNo> {
  const failures: VisionFailure[] = [];
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;

  if (openaiKey && openaiKey === deadOpenAi?.key) {
    failures.push({ provider: "openai", kind: "http", status: deadOpenAi.status, detail: deadOpenAi.detail });
  } else if (openaiKey) {
    const r = await askOpenAi(openaiKey, opts.prompt, opts.buf, opts.contentType);
    if ("answer" in r) {
      return { verdict: parseYesNo(r.answer), answered: true, provider: "openai", answer: r.answer, failures };
    }
    console.warn(
      `${opts.label} (OpenAI) ${r.failure.status ? `HTTP ${r.failure.status}` : "network error"}: ${r.failure.detail ?? ""}`,
    );
    failures.push(r.failure);
    if (r.failure.kind === "http" && !shouldFallBack(r.failure.status ?? 0)) {
      return { verdict: null, answered: false, answer: "", failures };
    }
  }

  if (!anthropicKey) {
    if (openaiKey) failures.push({ provider: "claude", kind: "not_configured" });
    return { verdict: null, answered: false, answer: "", failures };
  }

  const r = await askClaude(opts.prompt, opts.buf, opts.contentType);
  if ("answer" in r) {
    return { verdict: parseYesNo(r.answer), answered: true, provider: "claude", answer: r.answer, failures };
  }
  console.warn(
    `${opts.label} (Claude) ${r.failure.status ? `HTTP ${r.failure.status}` : r.failure.kind}: ${r.failure.detail ?? ""}`,
  );
  failures.push(r.failure);
  return { verdict: null, answered: false, answer: "", failures };
}

/** One provider's failure in plain Bulgarian, e.g. "OpenAI няма кредит". */
function failurePhrase(f: VisionFailure): string {
  const name = f.provider === "openai" ? "OpenAI" : "Claude";
  const d = f.detail ?? "";
  if (f.kind === "not_configured") return `${name} не е настроен`;
  if (f.kind === "network") return `${name} не отговаря`;
  if (f.kind === "unsupported_image") return `${name} не може да прочете снимката`;
  if (f.kind === "unparseable") return `${name} не даде ясен отговор`;
  const st = f.status ?? 0;
  if (st === 401) return `ключът за ${name} не е валиден`;
  if (st === 402 || /insufficient_quota|credit balance|billing/i.test(d)) return `${name} няма кредит`;
  if (st === 429) return f.provider === "openai" ? `${name} няма кредит или ограничава заявките` : `${name} ограничава заявките`;
  if (st === 403) return `${name} отказва достъп`;
  if (st >= 500) return `${name} е недостъпен в момента (грешка ${st})`;
  return `${name} върна грешка ${st}`;
}

/** "OpenAI няма кредит, Claude не отговаря": the last failure of each provider. */
export function describeVisionFailures(failures: VisionFailure[]): string {
  const last = new Map<VisionProvider, VisionFailure>();
  for (const f of failures) last.set(f.provider, f);
  return [...last.values()].map(failurePhrase).join(", ");
}
