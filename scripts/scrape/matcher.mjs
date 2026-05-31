// Re-export shell — the canonical matcher lives in src/lib/scrape/matcher.mjs,
// which is the copy the Vercel daily cron imports (via src/lib/cron-orchestrator.ts).
// Keeping ONE source of truth so a matching/alias tuning change can't silently
// diverge between the CLI tools and production. See memory note
// "drinkbring-scrape-lib-duplicated". The CLI-specific 1500ms politeness pacing
// still lives in this dir's common.mjs (intentionally distinct from prod's 600ms).
export * from "../../src/lib/scrape/matcher.mjs";
