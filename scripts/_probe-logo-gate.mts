import fs from "node:fs";
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const SCR = process.argv[2];
console.log("OPENAI_API_KEY present:", !!process.env.OPENAI_API_KEY, process.env.OPENAI_API_KEY ? `(…${process.env.OPENAI_API_KEY.slice(-4)})` : "");
// quick key liveness check
try {
  const r = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } });
  console.log("OpenAI /models status:", r.status, r.ok ? "(key LIVE)" : "(key DEAD)");
} catch(e){ console.log("OpenAI check err", (e as Error).message); }

// The module doesn't export isUsableLogo, so replicate the exact gate call on the Xbox image.
const xbox = fs.readFileSync(`${SCR}/belvedere-cached.png`);
const dataUrl = `data:image/png;base64,${xbox.toString("base64")}`;
const res = await fetch("https://api.openai.com/v1/chat/completions", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 3, temperature: 0, messages: [{ role: "user", content: [
    { type: "text", text: `This is supposed to be the brand logo or wordmark of the drinks brand "Belvedere". Answer "yes" if it is a logo, wordmark, emblem, or brand label on a plain background. Answer "no" if it is instead a movie or product poster, a photograph of people/scenery/a bottle, a screenshot, a chart, or clearly the logo of a DIFFERENT company than "Belvedere". Reply with ONLY "yes" or "no".` },
    { type: "image_url", image_url: { url: dataUrl, detail: "low" } } ] }] }),
});
const j: any = await res.json();
console.log("\nVISION GATE on the Xbox image, asked about Belvedere:");
console.log("  status:", res.status, "answer:", JSON.stringify(j?.choices?.[0]?.message?.content));
