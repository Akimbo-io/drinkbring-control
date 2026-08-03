#!/usr/bin/env node
/** Behavior checks for the 2026-08-03 matcher hardening (slash volumes + wine/sparkling guard). */
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";

let pass = 0, fail = 0;
const check = (cond, label) => {
  console.log(`  ${cond ? "✅" : "❌"} ${label}`);
  cond ? pass++ : fail++;
};

// ── slash volume notation ──
{
  const products = [
    { id: 1, name: "Водка Белуга Ноубъл 0.7л 40%" },
    { id: 2, name: "Водка Белуга Ноубъл 1.0л 40%" },
  ];
  const index = buildIndex(products);
  const m1 = findMatches("Водка Белуга Ноубъл 1/40", null, products, index);
  check(m1.length === 1 && m1[0].productId === 2, `"Белуга 1/40" → matches ONLY the 1L bottle (got ${JSON.stringify(m1)})`);
  const m07 = findMatches("Водка Белуга Ноубъл 0.7/40", null, products, index);
  check(m07.length === 1 && m07[0].productId === 1, `"Белуга 0.7/40" → matches ONLY the 0.7L bottle (got ${JSON.stringify(m07)})`);
}

// ── cask-ratio names must NOT parse as volume ──
{
  const products = [{ id: 3, name: "Bushmills Black Bush 80/20 PX Sherry Cask 1Л 40%" }];
  const index = buildIndex(products);
  const m = findMatches("Bushmills Black Bush 80/20 PX Sherry Cask 1L", null, products, index);
  check(m.length === 1, `"80/20" cask ratio still matches its own 1L twin (got ${JSON.stringify(m)})`);
}

// ── wine vs sparkling guard ──
{
  const products = [{ id: 4, name: "Шампанско Moet & Chandon Imperial Brut 750ml" }];
  const index = buildIndex(products);
  const wine = findMatches("Вино Moet & Chandon Imperial Brut 750ml", null, products, index);
  check(wine.length === 0, `still wine "Вино Moet Imperial" must NOT match our champagne (got ${JSON.stringify(wine)})`);
  const champ = findMatches("Шампанско Moet & Chandon Imperial Brut 750ml", null, products, index);
  check(champ.length === 1, `champagne ↔ champagne still matches (got ${JSON.stringify(champ)})`);
  const neutral = findMatches("Moet & Chandon Imperial Brut 750ml", null, products, index);
  check(neutral.length === 1, `unclassified name never rejected (got ${JSON.stringify(neutral)})`);
}

// ── "Пенливо вино" counts as sparkling, not still ──
{
  const products = [{ id: 5, name: "Просеко Mionetto Prosecco DOC Treviso 750ml" }];
  const index = buildIndex(products);
  const m = findMatches("Пенливо вино Mionetto Prosecco DOC Treviso 750ml", null, products, index);
  check(m.length === 1, `"Пенливо вино …Prosecco" still matches our Просеко (got ${JSON.stringify(m)})`);
}

console.log(`\n${fail === 0 ? "✅" : "❌"} ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
