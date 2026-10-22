/**
 * Live sample of the source-photo search for the products the operator reported.
 * Prints the query, the chosen URL (or the reason + operator message), and what
 * each engine did. Free engines only: run WITHOUT OPENAI_API_KEY / SERPAPI_API_KEY
 * so nothing paid fires (the photo check then falls open). Requests are spaced a
 * few seconds apart so Bing/DDG do not throttle us.
 *
 * Run: env -u OPENAI_API_KEY -u SERPAPI_API_KEY npx tsx scripts/_photo-search-sample.mts
 */
delete process.env.OPENAI_API_KEY;
delete process.env.SERPAPI_API_KEY;
const { findProductSourceImageDetailed } = await import("../src/lib/image-search");

const PRODUCTS: Array<[string, string]> = [
  ["Уиски Chivas Regal 18 years 700ml", "Уиски"],
  ["Уиски Laphroaig 10 years 700ml", "Уиски"],
  ["Уиски The Macallan 12 Years Double Cask 700ml", "Уиски"],
  ["Комплект уиски Four Roses Small Batch 700ml + 2 чаши", "Комплекти"],
];

for (const [i, [name, cat]] of PRODUCTS.entries()) {
  if (i) await new Promise((r) => setTimeout(r, 12000));
  const r = await findProductSourceImageDetailed(name, cat);
  console.log(`\n${name}`);
  console.log(`  query:   ${r.query}`);
  console.log(`  url:     ${r.url ?? "(none)"}`);
  if (!r.url) console.log(`  reason:  ${r.reason} | ${r.message}`);
  console.log(
    `  engines: ${r.engines.map((e) => `${e.engine}=${e.status}/${e.candidates.length}${e.detail ? ` (${e.detail})` : ""}`).join("; ")}`,
  );
}
