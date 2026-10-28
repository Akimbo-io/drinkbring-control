/**
 * Which AI image provider the catalog's AI slides use (the lifestyle scene in the
 * synchronous path, the clean-studio AI fallback, and the brand-mark lift).
 *
 *   "kie" (default) — straight to kie.ai, no OpenAI attempt.
 *   "openai" — gpt-image-2 first, kie.ai only as the automatic fallback (the
 *     behaviour before Oct 2026). Use once the OpenAI account has credit again.
 *
 * Kept for backwards compatibility: this is the "catalog" area of the shared
 * switch in src/lib/image-ai-provider.ts (CATALOG_AI_PROVIDER, else
 * IMAGE_AI_PROVIDER, else "kie").
 */
import { imageAiProvider, type ImageAiProvider } from "@/lib/image-ai-provider";

export type CatalogAiProvider = ImageAiProvider;

export function catalogAiProvider(
  env: Record<string, string | undefined> = process.env,
): CatalogAiProvider {
  return imageAiProvider("catalog", env);
}
