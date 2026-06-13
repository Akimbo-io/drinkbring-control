// Re-export shell — the canonical didico adapter lives in
// src/lib/scrape/didico.mjs (the copy the production cron uses).
// Edit there; this keeps a single source of truth. See memory note
// "drinkbring-scrape-lib-duplicated".
export * from "../../src/lib/scrape/didico.mjs";
