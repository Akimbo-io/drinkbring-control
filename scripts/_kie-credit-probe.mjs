// Measure kie.ai gpt4o-image real cost by diffing the account credit balance
// around one generation. Run: node scripts/_kie-credit-probe.mjs
import fs from "node:fs";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith("#") || !t.includes("=")) continue;
  const i = t.indexOf("=");
  if (!(t.slice(0, i).trim() in process.env)) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
}
const KEY = process.env.KIE_API_KEY;
const BASE = "https://api.kie.ai/api/v1/gpt4o-image";
const H = { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function credit() {
  const r = await fetch("https://api.kie.ai/api/v1/chat/credit", { headers: H });
  const j = await r.json();
  return j.data;
}

(async () => {
  const before = await credit();
  console.log("credit before:", before);

  const sub = await fetch(`${BASE}/generate`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ size: "3:2", nVariants: 1, prompt: "premium editorial photo of a whisky bottle on dark oak, magazine quality, no text" }),
  });
  const subJson = await sub.json();
  const taskId = subJson?.data?.taskId;
  console.log("submit:", sub.status, "taskId:", taskId);
  if (!taskId) { console.log("no taskId, body:", JSON.stringify(subJson).slice(0, 300)); return; }

  let flag, url;
  for (let i = 0; i < 30; i++) {
    await sleep(5000);
    const r = await fetch(`${BASE}/record-info?taskId=${encodeURIComponent(taskId)}`, { headers: H });
    const d = (await r.json())?.data;
    flag = d?.successFlag;
    if (flag === 1) { url = d?.response?.resultUrls?.[0]; break; }
    if (flag === 2 || flag === 3) { console.log("generation failed, flag", flag); break; }
    process.stdout.write(".");
  }
  console.log("\nflag:", flag, "url:", url ? "got image" : "none");

  await sleep(2000);
  const after = await credit();
  console.log("credit after:", after);
  console.log("DELTA (credits per image):", (before - after).toFixed(2));
})().catch((e) => { console.error(e); process.exit(1); });
