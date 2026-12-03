/**
 * Writes docs/db-schema.md: what the live database looks like now. Read-only.
 *
 *   pnpm db:schema            refresh the file
 *   pnpm db:schema --check    exit 1 when the file no longer matches the database
 *
 * Source: the database's own API description (tables, views, columns, links, functions).
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local or .env.
 * Run it after someone applies a new db/0NN_*.sql file. Not in there: access rules
 * (RLS), triggers and pg_cron jobs; those are in db/ and .claude/rules/jobs.md.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const OUT = "docs/db-schema.md";
const env = {};
for (const f of [".env", ".env.local"]) {
  if (!existsSync(f)) continue;
  for (const l of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const res = await fetch(`${url}/rest/v1/`, {
  headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/openapi+json" },
});
if (!res.ok) throw new Error(`The database answered ${res.status}`);
const spec = await res.json();

const typeOf = (p) => (p.enum ? p.enum.join(" / ") : p.format || p.type || "?");
const tables = Object.entries(spec.definitions ?? {}).sort(([a], [b]) => a.localeCompare(b));
const out = [
  "# Database: what it looks like now",
  "",
  "GENERATED from the live database by `pnpm db:schema`. Do not edit by hand.",
  "`key` = primary key, `-> table.column` = link to another table, `required` = cannot be empty.",
  "",
  `${tables.length} tables and views. Change them only with a new \`db/0NN_*.sql\` file, applied by hand.`,
  "",
];
for (const [name, def] of tables) {
  const required = new Set(def.required ?? []);
  const writable = spec.paths?.[`/${name}`]?.post ? "" : " (view, read only)";
  out.push(`## ${name}${writable}`, "", "| column | type | notes |", "|---|---|---|");
  for (const [col, p] of Object.entries(def.properties ?? {})) {
    const d = p.description ?? "";
    const fk = d.match(/<fk table='([^']+)' column='([^']+)'\/>/);
    const notes = [
      d.includes("<pk/>") && "key",
      fk && `-> ${fk[1]}.${fk[2]}`,
      required.has(col) && !d.includes("<pk/>") && "required",
      p.default !== undefined && `default ${String(p.default)}`,
    ].filter(Boolean);
    out.push(`| ${col} | ${typeOf(p)} | ${notes.join(", ").replace(/\|/g, "\\|")} |`);
  }
  out.push("");
}
const rpcs = Object.keys(spec.paths ?? {}).filter((p) => p.startsWith("/rpc/")).sort();
out.push("## Functions (called with `sb.rpc(...)`)", "", "| function | arguments |", "|---|---|");
for (const p of rpcs) {
  const body = (spec.paths[p].post?.parameters ?? []).find((x) => x.in === "body")?.schema;
  const req = new Set(body?.required ?? []);
  const args = Object.entries(body?.properties ?? {}).map(([n, a]) => `${n}${req.has(n) ? "" : "?"}: ${typeOf(a)}`);
  out.push(`| ${p.slice(5)} | ${args.join(", ").replace(/\|/g, "\\|") || "none"} |`);
}
out.push("");
const text = out.join("\n");

const old = existsSync(OUT) ? readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
if (process.argv.includes("--check")) {
  console.log(old === text ? "docs/db-schema.md matches the database" : "docs/db-schema.md is out of date: run pnpm db:schema");
  // exitCode, not exit(): on Windows exit() right after a fetch crashes Node.
  process.exitCode = old === text ? 0 : 1;
} else {
  writeFileSync(OUT, text);
  console.log(`${OUT}: ${tables.length} tables and views, ${rpcs.length} functions${old === text ? " (no change)" : ""}`);
}
