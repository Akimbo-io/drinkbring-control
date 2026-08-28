import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const SCR = process.argv[2];
async function enc(file: string, max = 660): Promise<string> {
  const img = await loadImage(fs.readFileSync(`${SCR}/${file}`));
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.round(img.width * s), h = Math.round(img.height * s);
  const c = createCanvas(w, h); const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = "high"; ctx.drawImage(img, 0, 0, w, h);
  return `data:image/jpeg;base64,${c.toBuffer("image/jpeg", 86).toString("base64")}`;
}
const I = {
  xbox: await enc("belvedere-cached.png"),
  logo: await enc("belvedere-brand-fresh.png"),
  cut: await enc("belv-studio.png"),
  full: await enc("u-belvedere.png"),
  fr: await enc("u-fourroses.png", 460),
  wine: await enc("u-wine.png", 460),
  beluga: await enc("g-beluga-after.png", 460),
  gg: await enc("u-greygoose.png", 520),
};
const html = `<title>Image generation — before / after</title>
<style>
:root{--paper:#f4efe4;--surface:#fffdf8;--surface2:#f9f3e7;--ink:#241d15;--muted:#6d6152;--faint:#9c8f7a;--line:#e6dcc7;--lineStrong:#d8cbb0;--brass:#a9711f;--brassInk:#8a5c16;--red:#b23a2f;--redSoft:#f6e4e0;--green:#4c7738;--greenSoft:#e4efdd;--shadow:0 1px 2px rgba(52,38,15,.05),0 10px 26px rgba(52,38,15,.07);--radius:16px;}
@media(prefers-color-scheme:dark){:root{--paper:#15110b;--surface:#1e1810;--surface2:#241d13;--ink:#f1e8d7;--muted:#b8ac95;--faint:#877a64;--line:#322819;--lineStrong:#453622;--brass:#d8a95c;--brassInk:#e6bd77;--red:#e07a6d;--redSoft:#3a1c18;--green:#8fbf6f;--greenSoft:#21300f;--shadow:0 1px 2px rgba(0,0,0,.3),0 12px 30px rgba(0,0,0,.4);}}
:root[data-theme=light]{--paper:#f4efe4;--surface:#fffdf8;--surface2:#f9f3e7;--ink:#241d15;--muted:#6d6152;--faint:#9c8f7a;--line:#e6dcc7;--lineStrong:#d8cbb0;--brass:#a9711f;--brassInk:#8a5c16;--red:#b23a2f;--redSoft:#f6e4e0;--green:#4c7738;--greenSoft:#e4efdd;}
:root[data-theme=dark]{--paper:#15110b;--surface:#1e1810;--surface2:#241d13;--ink:#f1e8d7;--muted:#b8ac95;--faint:#877a64;--line:#322819;--lineStrong:#453622;--brass:#d8a95c;--brassInk:#e6bd77;--red:#e07a6d;--redSoft:#3a1c18;--green:#8fbf6f;--greenSoft:#21300f;}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased}
.wrap{max-width:940px;margin:0 auto;padding:42px 20px 80px}
.eyebrow{font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:var(--brassInk);font-weight:700;margin:0 0 10px}
h1{font-family:Georgia,serif;font-weight:700;font-size:clamp(28px,5vw,42px);line-height:1.05;margin:0 0 14px;letter-spacing:-.01em;text-wrap:balance}
.lede{font-size:16.5px;color:var(--muted);max-width:64ch;margin:0 0 18px}
.live{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--green);background:var(--greenSoft);border:1px solid var(--green);border-radius:999px;padding:6px 13px}
.live .dot{width:8px;height:8px;border-radius:50%;background:var(--green)}
.fix{margin-top:40px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);overflow:hidden}
.fix-head{padding:20px 22px 4px}
.fix-tag{font-size:11.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--brassInk);font-weight:700}
.fix-title{font-family:Georgia,serif;font-size:22px;font-weight:600;margin:6px 0 6px}
.fix-desc{font-size:14px;color:var(--muted);margin:0 0 4px;max-width:70ch}
.fix-desc b{color:var(--ink);font-weight:600}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:0}
@media(max-width:560px){.pair{grid-template-columns:1fr}}
.cell{padding:18px 22px 22px;position:relative}
.cell.before{border-right:1px solid var(--line)}
@media(max-width:560px){.cell.before{border-right:0;border-bottom:1px solid var(--line)}}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-radius:999px;margin-bottom:12px}
.badge.b{color:var(--red);background:var(--redSoft)}
.badge.a{color:var(--green);background:var(--greenSoft)}
.shot{width:100%;aspect-ratio:1;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:10px;display:block}
.cap{font-size:12.5px;color:var(--faint);margin-top:10px}
.cap b{color:var(--ink);font-weight:600}
.cell.before .cap b{color:var(--red)}
.cell.after .cap b{color:var(--green)}
.strip{margin-top:40px}
.strip h2{font-family:Georgia,serif;font-size:19px;font-weight:600;margin:0 0 4px}
.strip p{font-size:14px;color:var(--muted);margin:0 0 16px;max-width:70ch}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
@media(max-width:560px){.grid3{grid-template-columns:1fr 1fr}}
.mini{background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);padding:12px;text-align:center}
.mini img{width:100%;aspect-ratio:1;object-fit:contain;background:#fff;border-radius:8px}
.mini .n{font-size:12.5px;font-weight:600;margin-top:8px}
.mini .t{font-size:11px;color:var(--faint)}
.foot{margin-top:40px;padding:20px 22px;border-radius:var(--radius);background:var(--surface2);border:1px solid var(--lineStrong)}
.foot h3{font-family:Georgia,serif;margin:0 0 10px;font-size:18px}
.foot table{border-collapse:collapse;font-size:14px;margin:0 0 12px}
.foot td{padding:3px 16px 3px 0;color:var(--muted)}.foot td b{color:var(--ink)}
.foot p{margin:0;font-size:14px;color:var(--muted)}.foot p b{color:var(--brassInk)}
</style>
<div class="wrap">
  <p class="eyebrow">Каталог · Image generation</p>
  <h1>What the fixes changed</h1>
  <p class="lede">Two things broke on the Belvedere product, and both are fixed and live. Below is the real output from the pipeline, before and after — same product, same source photo, just the corrected logic.</p>
  <span class="live"><span class="dot"></span>Both fixes merged &amp; deployed to production</span>

  <section class="fix">
    <div class="fix-head">
      <div class="fix-tag">Fix 1 · Марка slide</div>
      <div class="fix-title">The brand logo was an Xbox logo</div>
      <p class="fix-desc">The check that confirms a downloaded logo is the right brand was silently skipped when the server had no vision key (which happens on preview deploys), so a wrong image slipped into the cache. Now it <b>fails safe</b>, and clean white-background logos are used directly — so Belvedere shows its <b>real logo</b>.</p>
    </div>
    <div class="pair">
      <div class="cell before"><span class="badge b">&#9679; Before</span><img class="shot" src="${I.xbox}" alt="Xbox logo shown for Belvedere"><div class="cap"><b>Wrong logo</b> — an Xbox icon cached as &#8222;Belvedere&#8220;</div></div>
      <div class="cell after"><span class="badge a">&#10003; After</span><img class="shot" src="${I.logo}" alt="Real Belvedere logo"><div class="cap"><b>Real Belvedere Vodka logo</b>, crisp, free (no AI)</div></div>
    </div>
  </section>

  <section class="fix">
    <div class="fix-head">
      <div class="fix-tag">Fix 2 · Студио slide</div>
      <div class="fix-title">The bottle was chopped in half</div>
      <p class="fix-desc">Belvedere's lower half is clear <b>frosted glass</b>. A shadow-removal step read that glass as a ground shadow and cut it off at the label. That step now skips cut-out sources — so the <b>whole bottle</b> renders, down to the base, with its reflection.</p>
    </div>
    <div class="pair">
      <div class="cell before"><span class="badge b">&#9679; Before</span><img class="shot" src="${I.cut}" alt="Belvedere cut off at the label"><div class="cap"><b>Cut off</b> at &#8222;BELVEDERE&#8220; — lower glass removed</div></div>
      <div class="cell after"><span class="badge a">&#10003; After</span><img class="shot" src="${I.full}" alt="Full Belvedere bottle"><div class="cap"><b>Full bottle</b> to &#8222;POLAND 70cl&#8220; with reflection</div></div>
    </div>
  </section>

  <section class="strip">
    <h2>Other bottles — no regression</h2>
    <p>The fix is targeted, so ordinary bottles render exactly as before. Verified just now with the real pipeline:</p>
    <div class="grid3">
      <div class="mini"><img src="${I.fr}" alt="Four Roses"><div class="n">Four Roses</div><div class="t">full &middot; correct &#10003;</div></div>
      <div class="mini"><img src="${I.wine}" alt="Tagaro wine"><div class="n">Tagaro (wine)</div><div class="t">full &middot; correct &#10003;</div></div>
      <div class="mini"><img src="${I.beluga}" alt="Beluga"><div class="n">Beluga</div><div class="t">full &middot; correct &#10003;</div></div>
    </div>
  </section>

  <section class="fix" style="border-color:var(--lineStrong)">
    <div class="fix-head">
      <div class="fix-tag" style="color:var(--muted)">Honest note · one case still hard</div>
      <div class="fix-title">Clear bottles on a pure-white photo</div>
      <p class="fix-desc">When a bottle's lower half is <b>clear glass photographed on a white background</b>, that glass is literally the <b>same colour as the paper</b> — so the auto cut-out can't tell them apart and clips the base. Grey Goose still loses its rounded base for this reason. It's a real limit of any colour-based cut-out, not the same bug as Belvedere (which is fully fixed). I can make these specific bottles fall back to an <b>AI-drawn full bottle</b> (small cost per bottle) if you want them perfect — your call.</p>
    </div>
    <div style="padding:0 22px 22px"><img class="shot" style="max-width:340px;margin:0 auto" src="${I.gg}" alt="Grey Goose base still clipped"><div class="cap" style="text-align:center">Grey Goose — base still clipped (clear glass = white paper)</div></div>
  </section>

  <div class="foot">
    <h3>Timing &amp; what to do</h3>
    <table>
      <tr><td><b>Slide 1 (Студио) + 2 (Марка)</b></td><td>~10&ndash;40 seconds (together)</td></tr>
      <tr><td><b>Slide 3 (Сцена, AI)</b></td><td>1&ndash;3 minutes</td></tr>
    </table>
    <p>Products generated <b>before</b> these fixes still carry the old images — <b>regenerate</b> them to pull the corrected slides.</p>
  </div>
</div>`;
fs.writeFileSync(`${SCR}/gen-diff.html`, html);
console.log(`wrote gen-diff.html (${(html.length / 1024) | 0}kB)`);
