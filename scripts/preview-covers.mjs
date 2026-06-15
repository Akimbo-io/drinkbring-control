/**
 * Local cover preview — renders sample blog covers with the new pipeline
 * (Cormorant Garamond title + DrinkBring logo + SEO slug names) and builds a
 * standalone HTML page. Nothing is uploaded; output goes to a temp folder.
 *
 * Run from the repo root:  node scripts/preview-covers.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { composeBlogCover } from "../src/lib/blog-cover.ts";

const OUT = "C:/Users/babas/AppData/Local/Temp/drinkbring-preview";
fs.mkdirSync(OUT, { recursive: true });

// Variety: gift roundup, short title (big type), long title (auto-shrink), guide.
const samples = [
  { bg: "public/creatives/post-3-macallan.png", title: "Топ уискита за подарък: как да изберем за специален повод", slug: "top-uiskita-za-podaruk", tag: "Подаръци · дълго заглавие (авто-свиване)" },
  { bg: "public/creatives/post-5-barolo.png", title: "Кое вино с каква храна", slug: "vino-s-hrana", tag: "Гид · късо заглавие (едър шрифт)" },
  { bg: "public/creatives/post-4-penicillin.png", title: "Перфектният джин-тоник у дома", slug: "perfektniyat-dzhin-tonik", tag: "Коктейл · средно заглавие" },
  { bg: "public/creatives/post-2-hibiki.png", title: "Видове уиски, обяснени просто", slug: "vidove-uiski-obyasneni", tag: "Образователно · средно заглавие" },
];

const cards = [];
for (const s of samples) {
  const bg = fs.readFileSync(path.join(process.cwd(), s.bg));
  const png = await composeBlogCover(bg, s.title);
  const fname = `${s.slug}-cover.png`;
  fs.writeFileSync(path.join(OUT, fname), png);
  cards.push({ ...s, fname });
  console.log(`✓ ${fname} (${(png.length / 1024).toFixed(0)} KB)`);
}

const cardHtml = cards
  .map(
    (c) => `
    <figure class="card">
      <img src="./${c.fname}" alt="${c.title}" />
      <figcaption>
        <span class="tag">${c.tag}</span>
        <code>${c.fname}</code>
      </figcaption>
    </figure>`,
  )
  .join("");

const html = `<!doctype html>
<html lang="bg"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>DrinkBring · Преглед на корици</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; background:#0c1018; color:#e7e9ee; font-family: ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif; }
  header { padding:40px 48px 8px; }
  h1 { margin:0; font-size:26px; font-weight:650; letter-spacing:-.01em; }
  .sub { color:#9aa3b2; margin:8px 0 0; font-size:15px; max-width:760px; line-height:1.5; }
  .legend { display:flex; gap:18px; flex-wrap:wrap; margin:18px 48px 0; padding:14px 18px; background:#121826; border:1px solid #1e2738; border-radius:12px; }
  .legend b { color:#c79a52; }
  .legend span { font-size:13px; color:#aab2c0; }
  .grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(440px,1fr)); gap:26px; padding:28px 48px 64px; }
  .card { margin:0; background:#121826; border:1px solid #1e2738; border-radius:14px; overflow:hidden; box-shadow:0 10px 30px rgba(0,0,0,.35); }
  .card img { display:block; width:100%; height:auto; }
  figcaption { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px; }
  .tag { font-size:13px; color:#aab2c0; }
  code { font-size:12px; color:#7fd1a8; background:#0c1320; padding:5px 9px; border-radius:7px; }
  footer { padding:0 48px 56px; color:#7a8394; font-size:13px; }
</style></head>
<body>
  <header>
    <h1>Нови корици за блога — локален преглед</h1>
    <p class="sub">Така изглеждат корците с новия процес. Текстът вече НЕ се рисува от AI, а се налага от нас с истински шрифт, така че всяка корица е консистентна. Нищо не е качено на сайта.</p>
  </header>
  <div class="legend">
    <span><b>Шрифт:</b> Cormorant Garamond (заглавие)</span>
    <span><b>Лого:</b> долу вдясно</span>
    <span><b>Златна черта</b> над заглавието</span>
    <span><b>Затъмнение</b> долу за четимост</span>
    <span><b>SEO име на файла</b> от слъга (зелено)</span>
  </div>
  <div class="grid">${cardHtml}</div>
  <footer>Генерирано локално · ${cards.length} корици · фон от public/creatives (демо продукти)</footer>
</body></html>`;

const dest = path.join(OUT, "index.html");
fs.writeFileSync(dest, html);
console.log(`\nHTML: ${dest}`);
