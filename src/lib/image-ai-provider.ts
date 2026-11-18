/**
 * Which AI image provider each area uses: kie.ai or OpenAI (gpt-image-2).
 *
 *   "kie" (default) — straight to kie.ai, no OpenAI attempt. The default since
 *     Oct 2026 because the OpenAI account has no credit: every gpt-image-2 call
 *     answered 429 first and burned request time before anything useful started.
 *   "openai" — gpt-image-2 first, kie.ai as the automatic fallback when OpenAI
 *     fails fast (no credit, bad key). Use once the OpenAI account has credit.
 *
 * Areas:
 *   catalog — catalog AI slides (scene, clean-studio AI fallback, brand-mark lift)
 *   blog    — blog hero + cover (button, auto-draft cron, blog-cover-heal cron)
 *   social  — social post images (/api/social/generate-post)
 *
 * Resolution, first match wins (values are case-insensitive, anything other than
 * "kie" / "openai" is ignored):
 *   1. the area's own env: CATALOG_AI_PROVIDER / BLOG_AI_PROVIDER / SOCIAL_AI_PROVIDER
 *   2. IMAGE_AI_PROVIDER (one switch for every area)
 *   3. "kie"
 *
 * CATALOG_AI_PROVIDER predates this file (PR #94) and keeps working unchanged.
 */
export type ImageAiProvider = "kie" | "openai";
export type ImageAiArea = "catalog" | "blog" | "social";

export const IMAGE_AI_AREA_ENV: Record<ImageAiArea, string> = {
  catalog: "CATALOG_AI_PROVIDER",
  blog: "BLOG_AI_PROVIDER",
  social: "SOCIAL_AI_PROVIDER",
};

/** In "openai" mode, an OpenAI failure that came back faster than this (no
 *  credit, bad key, rejected request) still leaves time for a full kie.ai render
 *  inside Vercel's 300s cap, so we fall back. A slow failure does not. */
export const OPENAI_FAST_FAIL_MS = 30_000;

function parse(v: string | undefined): ImageAiProvider | null {
  const s = v?.trim().toLowerCase();
  return s === "kie" || s === "openai" ? s : null;
}

export function imageAiProvider(
  area: ImageAiArea,
  env: Record<string, string | undefined> = process.env,
): ImageAiProvider {
  return parse(env[IMAGE_AI_AREA_ENV[area]]) ?? parse(env.IMAGE_AI_PROVIDER) ?? "kie";
}
