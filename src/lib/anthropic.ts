/**
 * Shared Anthropic Messages API caller.
 *
 * One non-streaming POST → trimmed plain text. Extracted from ai-enrichment so
 * catalog enrichment and social-caption generation share a single, correct
 * implementation (auth header, version pin, content-block flattening, error
 * surfacing). Streaming generations (blog) read the reply themselves, but the
 * request leaves through anthropicPost() here: the only way to api.anthropic.com.
 */
import { acceptedIf2xx, checkCall, type KeyCheck } from "@/lib/key-check";
import { serviceKey } from "@/lib/service-keys";

const ANTHROPIC_VERSION = "2023-06-01";
export const DEFAULT_MODEL = "claude-sonnet-4-6";

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** Media types the Messages API accepts for a base64 image block. */
export type ClaudeImageMediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

/** A base64 image sent ahead of the text in the user turn (vision). */
export type ClaudeImage = { mediaType: ClaudeImageMediaType; data: string };

/** Non-2xx answer from the API. `status` lets callers tell "out of credit" or
 *  "bad key" apart from a transient error without parsing the message. */
export class AnthropicHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Anthropic HTTP ${status}: ${body.slice(0, 200)}`);
    this.name = "AnthropicHttpError";
  }
}

// What the team sees when the Claude ACCOUNT is the problem. Every route
// forwards `error.message` and every screen passes Bulgarian text through, so
// these reach the person who pressed the button instead of „опитай пак“.
export const CLAUDE_NO_CREDIT =
  "AI сметката (Claude) е без кредит, затова това не стана. Повторен опит няма да помогне: собственикът на сметката трябва да я зареди. Това не е „Баланс“ в таблото.";
export const CLAUDE_BAD_KEY =
  "Ключът за AI (Claude) не е валиден, затова това не стана. Човекът, който поддържа таблото, трябва да сложи нов ключ.";
export const CLAUDE_NO_KEY =
  "AI (Claude) не е настроен: липсва ключ. Човекът, който поддържа таблото, трябва да го добави.";

/**
 * Plain-Bulgarian reason when the account itself is the problem (empty
 * prepaid credit, rejected key), else null. Matched on the reply text, not the
 * status alone: an empty account is a plain 400, the same status as a
 * malformed request.
 */
export function claudeAccountProblem(status: number, body: string): string | null {
  if (/credit balance/i.test(body)) return CLAUDE_NO_CREDIT;
  if (status === 401 || /authentication_error|invalid x-api-key/i.test(body)) return CLAUDE_BAD_KEY;
  return null;
}

/** An AnthropicHttpError (same status/body, so vision-check etc. read it as
 *  before) whose message is the plain-Bulgarian reason. Retrying never helps. */
export class ClaudeAccountError extends AnthropicHttpError {
  constructor(status: number, body: string, reason: string) {
    super(status, body);
    this.message = reason;
    this.name = "ClaudeAccountError";
  }
}

/** The error to throw for a non-2xx Messages API answer. */
export function anthropicError(status: number, body: string): AnthropicHttpError {
  const reason = claudeAccountProblem(status, body);
  return reason ? new ClaudeAccountError(status, body, reason) : new AnthropicHttpError(status, body);
}

/** Send one Messages API request. Throws the plain-Bulgarian reason when no key is set. */
export async function anthropicPost(body: Record<string, unknown>, beta?: string): Promise<Response> {
  const key = await serviceKey("anthropic");
  if (!key) throw new Error(CLAUDE_NO_KEY);
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
      ...(beta ? { "anthropic-beta": beta } : {}),
    },
    body: JSON.stringify(body),
  });
}

export async function callClaude(opts: {
  system: string;
  user: string;
  model?: string;
  maxTokens?: number;
  /** Adaptive thinking (Opus/Sonnet 5.5-era models). Never combined with
   *  temperature/top_p/budget_tokens/prefill — those 400 on current models. */
  adaptiveThinking?: boolean;
  /** output_config.effort — set it explicitly (Opus 5.5 defaults to medium). */
  effort?: ClaudeEffort;
  /** Structured output: the reply is JSON matching this schema (output_config.format). */
  jsonSchema?: Record<string, unknown>;
  /** Server-side refusal fallback (`fallbacks: "default"`, Claude API only). */
  refusalFallback?: boolean;
  /** Images placed before the `user` text in the same turn (vision checks). */
  images?: ClaudeImage[];
}): Promise<string> {
  const outputConfig: Record<string, unknown> = {};
  if (opts.effort) outputConfig.effort = opts.effort;
  if (opts.jsonSchema) outputConfig.format = { type: "json_schema", schema: opts.jsonSchema };

  const res = await anthropicPost(
    {
      model: opts.model ?? DEFAULT_MODEL,
      max_tokens: opts.maxTokens ?? 1200,
      system: opts.system,
      messages: [
        {
          role: "user",
          content: opts.images?.length
            ? [
                ...opts.images.map((img) => ({
                  type: "image",
                  source: { type: "base64", media_type: img.mediaType, data: img.data },
                })),
                { type: "text", text: opts.user },
              ]
            : opts.user,
        },
      ],
      ...(opts.adaptiveThinking ? { thinking: { type: "adaptive" } } : {}),
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
      ...(opts.refusalFallback ? { fallbacks: "default" } : {}),
    },
    opts.refusalFallback ? "server-side-fallback-2026-07-01" : undefined,
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw anthropicError(res.status, body);
  }

  const data = (await res.json()) as {
    content?: { type: string; text?: string }[];
    stop_reason?: string;
  };
  if (data.stop_reason === "refusal") throw new Error("Anthropic declined the request (refusal)");
  // A truncated structured reply is unusable JSON; plain-text callers keep the
  // old behaviour (they get whatever text arrived).
  if (opts.jsonSchema && data.stop_reason === "max_tokens") {
    throw new Error("Anthropic reply hit max_tokens (truncated JSON)");
  }
  const text = data.content
    ?.filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Anthropic returned empty content");
  return text;
}

/** Free: lists one model. Says nothing about the credit. */
export function checkAnthropicKey(key: string): Promise<KeyCheck> {
  return checkCall(
    (signal) =>
      fetch("https://api.anthropic.com/v1/models?limit=1", {
        headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
        signal,
      }),
    acceptedIf2xx,
  );
}
