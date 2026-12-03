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

/**
 * Free: reads how many searches are left. The answer also holds the key and the
 * account email, so only the number leaves this function.
 * @param {string} key
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ status: number, left: number | null }>}
 */
export async function serpApiAccount(key, signal) {
  const u = new URL("https://serpapi.com/account.json");
  u.searchParams.set("api_key", key);
  const res = await fetch(u, { signal });
  const d = res.ok ? await res.json() : {};
  return { status: res.status, left: typeof d.total_searches_left === "number" ? d.total_searches_left : null };
}
