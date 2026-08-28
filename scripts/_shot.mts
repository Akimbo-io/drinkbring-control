import { chromium } from "playwright";
const src = process.argv[2], out = process.argv[3];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 1400 }, deviceScaleFactor: 2 });
await p.goto("file:///" + src.replace(/\\/g, "/"), { waitUntil: "networkidle" });
await p.screenshot({ path: out, clip: { x: 0, y: 0, width: 1000, height: 1400 } });
await b.close();
console.log("shot →", out);
