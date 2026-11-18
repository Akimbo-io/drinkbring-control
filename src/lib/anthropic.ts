/**
 * Shared Anthropic Messages API caller.
 *
 * One non-streaming POST → trimmed plain text. Extracted from ai-enrichment so
 * catalog enrichment and social-caption generation share a single, correct
 * implementation (auth header, version pin, content-block flattening, error
 * surfacing). Streaming generations (blog) have their own path.
 */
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
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const outputConfig: Record<string, unknown> = {};
  if (opts.effort) outputConfig.effort = opts.effort;
  if (opts.jsonSchema) outputConfig.format = { type: "json_schema", schema: opts.jsonSchema };

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
      ...(opts.refusalFallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
    },
    body: JSON.stringify({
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
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new AnthropicHttpError(res.status, body);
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
