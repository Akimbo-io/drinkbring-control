import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const { composeStudioNoKey } = await import("../src/lib/studio-nokey");
const srcs = JSON.parse(fs.readFileSync(".out/autofind-sources.json", "utf8"));
for (const sku of ["24042", "24123", "23987", "23596"]) {
  const r = await fetch(srcs[sku], { headers: { "user-agent": "Mozilla/5.0" } });
  const buf = await composeStudioNoKey(Buffer.from(await r.arrayBuffer()));
  if (buf) fs.writeFileSync(`${process.env.CLAUDE_JOB_DIR}/tmp/gap-${sku}.png`, buf);
  console.log(sku, buf ? "ok" : "FAIL");
}
