/**
 * Which AI image provider the catalog's AI slides use (the lifestyle scene in the
 * synchronous path, and the clean-studio AI fallback).
 *
 *   "kie" (default) — straight to kie.ai, no OpenAI attempt. Set as the default in
 *     Oct 2026 because the OpenAI account has no credit: every gpt-image-2 call
 *     failed first and burned request time before the kie fallback even started.
 *   "openai" — gpt-image-2 first, kie.ai only as the automatic fallback (the
 *     behaviour before Oct 2026). Use once the OpenAI account has credit again.
 *
 * Set with env CATALOG_AI_PROVIDER. Anything unrecognised falls back to "kie".
 */
export type CatalogAiProvider = "kie" | "openai";

export function catalogAiProvider(
  env: Record<string, string | undefined> = process.env,
): CatalogAiProvider {
  return env.CATALOG_AI_PROVIDER?.trim().toLowerCase() === "openai" ? "openai" : "kie";
}
