/**
 * The only way to SerpAPI (paid Google search, about $0.01 per call). Plain .mjs
 * with no imports, because web-search.mjs is also loaded by plain Node.
 * The URL carries the key: never log it.
 */
export function serpApiUrl(key, params) {
  const u = new URL("https://serpapi.com/search.json");
  for (const [name, value] of Object.entries(params)) u.searchParams.set(name, value);
  u.searchParams.set("api_key", key);
  return u;
}
