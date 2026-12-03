/**
 * Repo rules: mistakes that type checks and unit tests cannot see. No network, no keys.
 * Run: node --test scripts/_repo-rules.test.mjs
 *
 * Each rule exists because it was broken once:
 *  - a scheduled endpoint missing from the front gate was sent to /login (social-sync, found 3 Dec 2026)
 *  - a screen could write to the shop in test mode (approve-product, fixed 3 Dec 2026)
 *  - the guide named failures and files that no longer existed
 *  - the blog cover went to the shop past the shop connection (blog-publish, fixed 3 Dec 2026)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// Tracked files plus new ones not yet committed, minus deleted ones.
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split(/\r?\n/)
  .filter((f) => f && existsSync(f));
const read = (f) => readFileSync(f, "utf8");
const inSrc = files.filter((f) => /^src\/.*\.(ts|tsx|mjs)$/.test(f));
const routes = files.filter((f) => /^src\/app\/api\/.*\/route\.ts$/.test(f));

test("every API endpoint checks a login or a secret", () => {
  const open = routes.filter((f) => !/getAuthUser|unauthorized\(\)|CRON_SECRET|WEBHOOK_SECRET|STUDIO_WORKER_SECRET/.test(read(f)));
  assert.deepEqual(open, [], "add getAuthUser() or a secret check");
});

test("every settings endpoint that changes something is for owners only", () => {
  const changing = routes.filter((f) => f.startsWith("src/app/api/settings/") && /export async function (POST|PUT|PATCH|DELETE)/.test(read(f)));
  assert.ok(changing.length >= 3);
  const open = changing.filter((f) => !read(f).includes('profile.role === "owner" && profile.active'));
  assert.deepEqual(open, [], "only an active owner may change settings");
  // Keys: both actions ask first, and stop when the answer is no.
  const keys = read("src/app/api/settings/connections/route.ts");
  assert.equal(keys.split("await requireOwner();").length - 1, 2);
  assert.equal(keys.split("if (stop) return stop;").length - 1, 2);
});

test("every scheduled endpoint passes the front gate", () => {
  const gate = read("src/lib/supabase/middleware.ts");
  const missing = routes
    .filter((f) => f.startsWith("src/app/api/cron/"))
    .map((f) => f.replace("src/app", "").replace("/route.ts", ""))
    .filter((p) => !gate.includes(`"${p}"`));
  assert.deepEqual(missing, [], "add it to PUBLIC_ENDPOINTS, or the caller is redirected to /login");
});

test("every file that writes to the live shop checks the live/test switch", () => {
  const writes = [...read("src/lib/cloudcart.ts").matchAll(/^export async function ((?:patch|create|update|delete|set|link|attach)\w+)/gm)].map((m) => m[1]);
  assert.ok(writes.length >= 11, "the list of shop-writing functions was not found");
  // Inside the shop connection: one place sends, and it asks the switch first (_live-guard.test.mts tries all).
  const shop = read("src/lib/cloudcart.ts").replace(/\r\n/g, "\n");
  const start = shop.indexOf("async function shopWrite(");
  const end = shop.indexOf("\n}\n", start);
  assert.ok(shop.slice(start, end).includes("await requireLiveMode();"), "shopWrite() must ask requireLiveMode()");
  const rest = shop.slice(0, start) + shop.slice(end);
  assert.ok(!/method\s*[:,]/.test(rest), "write to the shop only through shopWrite()");
  const call = new RegExp(`\\b(${writes.join("|")})\\(`);
  const bad = inSrc.filter((f) => f !== "src/lib/cloudcart.ts" && call.test(read(f)) && !read(f).includes("isLiveMode("));
  assert.deepEqual(bad, [], "call isLiveMode() before writing");
  const guide = read("CLAUDE.md");
  assert.deepEqual(writes.filter((w) => !guide.includes(w)), [], "list the new shop-writing function in CLAUDE.md section 2");
});

test("every outside service has one doorway, and keys are read in one file", () => {
  const doorway = {
    "https://api.anthropic.com": "src/lib/anthropic.ts",
    "https://api.openai.com": "src/lib/openai.ts",
    "https://api.kie.ai": "src/lib/kie.ts",
    "https://serpapi.com": "src/lib/serpapi.mjs",
    "https://api.buffer.com": "src/lib/buffer.ts",
    "https://api.resend.com": "src/lib/resend.ts",
    "https://generativelanguage.googleapis.com": "src/lib/gemini.ts",
    "https://cdn.brandfetch.io": "src/lib/brand-logo.ts",
    '"X-CloudCart-ApiKey"': "src/lib/cloudcart.ts",
  };
  for (const [mark, home] of Object.entries(doorway)) {
    assert.ok(read(home).includes(mark), `${home} no longer names ${mark}`);
    // connections-info.ts only holds "get a key here" links for people.
    const others = inSrc.filter((f) => f !== home && f !== "src/lib/connections-info.ts" && read(f).includes(mark));
    assert.deepEqual(others, [], `call ${mark} through ${home}`);
  }
  // JINA_API_KEY belongs to the old storefront reader, which is being retired.
  const key = /process\.env\.(?!JINA_)(\w+_API_KEY|BRANDFETCH_CLIENT_ID)/;
  const strays = inSrc.filter((f) => f !== "src/lib/service-keys.ts" && key.test(read(f)));
  assert.deepEqual(strays, [], "read keys with serviceKey() from src/lib/service-keys.ts");
});

test("the answers of async checks are waited for", () => {
  // `!isLiveMode()` without await is always false: the type check lets it through.
  // Allowed: after await / return / function, at the start of a line (Promise.all list), in a comment.
  const bare =
    /(?<!\b(?:await|return|function)\s+)(?<!^\s*)(?<!(?:\/\/|\*).*)\b(?:isLiveMode|requireLiveMode|serviceKey|keySource|isBufferConfigured|visionCheckConfigured)\(/m;
  assert.deepEqual(inSrc.filter((f) => bare.test(read(f))), [], "put await before the call");
});

test("every file named in the guide, the rules and the skills exists", () => {
  const docs = files.filter((f) => f === "CLAUDE.md" || f === "README.md" || f === "docs/START-TUK.md" || /^\.claude\/(skills|rules)\/.*\.md$/.test(f));
  const missing = [];
  for (const d of docs) {
    for (const [, p] of read(d).matchAll(/`((?:src|db|docs|scripts|tools|public|\.claude|\.github)\/[\w./()[\]@-]+\.(?:ts|tsx|mts|mjs|md|sql|json|py|sh|png|yml))`/g)) {
      if (!existsSync(p)) missing.push(`${d}: ${p}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("the guide stays short enough to be followed", () => {
  const lines = read("CLAUDE.md").split(/\r?\n/).length;
  assert.ok(lines <= 200, `CLAUDE.md has ${lines} lines; move area details to .claude/rules/`);
});

test("every setting the code reads is listed in .env.example", () => {
  const listed = new Set([...read(".env.example").matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
  const used = new Set(inSrc.flatMap((f) => [...read(f).matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1])));
  const platform = new Set(["VERCEL", "NODE_ENV"]); // set by the host, not by us
  assert.deepEqual([...used].filter((v) => !listed.has(v) && !platform.has(v)).sort(), []);
});

test("database files have unique numbers", () => {
  const nums = files.filter((f) => /^db\/\d{3}_.*\.sql$/.test(f)).map((f) => f.slice(3, 6));
  const dup = nums.filter((n, i) => nums.indexOf(n) !== i && n !== "036"); // 036 was used twice in 2026
  assert.deepEqual(dup, []);
});
