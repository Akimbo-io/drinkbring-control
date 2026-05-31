// Re-export shell — the canonical brand-alias list lives in
// src/lib/scrape/brand-aliases.mjs (the copy the production cron uses).
// Edit there; this keeps a single source of truth. See memory note
// "drinkbring-scrape-lib-duplicated".
export * from "../../src/lib/scrape/brand-aliases.mjs";
