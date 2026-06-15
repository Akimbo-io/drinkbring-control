// TEMP preview route — renders a sample article through the REAL renderArticle so
// we can eyeball the new blog layout (TOC, superlative cards, trust block) and the
// Recipe JSON-LD locally. Nothing is saved or published. Delete after review.
import { NextResponse } from "next/server";
import { renderArticle, type BlogDoc } from "@/lib/blog-generate";
import type { ShortlistProduct } from "@/lib/blog-standard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Real DrinkBring catalog products (pulled live from Supabase) so the preview
// uses real photos, names, prices and links — exactly what the live blog renders.
const products: ShortlistProduct[] = [
  { id: 1, name: "Glenfiddich 15 Years (комплект с 2 чаши)", category: "Single Malt · Шотландия", priceEur: 32.21, image: "https://drinkbring.com/cdn/img/products/5115/glenfiddich-with-2-glasses-15-y-o-image_5e7cbd77749f5.jpeg?width=600&height=600", url: "https://drinkbring.com/product/glenfiddich-with-2-glasses-15-yo" },
  { id: 2, name: "The Glenlivet First Fill 12 Years", category: "Single Malt · Шотландия", priceEur: 32.72, image: "https://drinkbring.com/cdn/img/products/5154/glenlivet-first-fill-12-y-o-image_5e7cbdac3ac5c.jpeg?width=600&height=600", url: "https://drinkbring.com/product/glenlivet-first-fill-12-yo" },
  { id: 3, name: "Aberlour 10 Years Forest Reserve", category: "Single Malt · Шотландия", priceEur: 31.19, image: "https://drinkbring.com/cdn/img/products/5106/aberlour-10-68385343b9bc7.webp?width=600&height=600", url: "https://drinkbring.com/product/aberlour-10-yo" },
  { id: 4, name: "Talisker Game of Thrones", category: "Single Malt · Айла", priceEur: 33.67, image: "https://drinkbring.com/cdn/img/products/6364/talisker-game-of-thrones-image_5f68971c777ad.jpeg?width=600&height=600", url: "https://drinkbring.com/product/talisker-game-of-thrones" },
];

const doc: BlogDoc = {
  title: "7-те най-добри уискита за подарък през 2026",
  slug: "nay-dobri-uiskita-za-podarak-2026",
  meta_title: "7-те най-добри уискита за подарък (2026) | DrinkBring",
  meta_description:
    "Кои уискита са най-сигурният подарък през 2026: единичен малц, японско и достъпно качество, с актуални цени и идея за коктейл.",
  category: "Уиски",
  tags: ["уиски за подарък", "подарък", "single malt"],
  intro_html:
    "<p>Бутилка добро уиски е подарък, който почти винаги попада в целта, стига да познаете нивото на човека отсреща. Един начинаещ ще оцени мекото, плодово уиски; ценителят иска характер и история в чашата. Затова подбрахме няколко сигурни избора за всеки бюджет, обяснихме за кого е всеки от тях и добавихме една класическа рецепта, с която подаръкът се превръща в цяло преживяване.</p>",
  snippet_answer:
    "Най-сигурният подарък е разпознаваем единичен малц на 12 години: познато име, красива кутия и вкус, който се харесва на мнозинството.",
  blocks: [
    { type: "section", heading: "Как избрахме селекцията", html: "<p><strong>Подаръкът трябва да изглежда колкото струва.</strong> Затова подбирахме по три неща: разпознаваемост на марката, качество спрямо цената и колко добре изглежда бутилката в ръката.</p><blockquote>Добрата бутилка е жест, който се помни дълго след като последната глътка е изпита.</blockquote><p>Всички предложения по-долу са реално в наличност при нас, с актуални цени от каталога. Няма да се окажете пред изчерпан артикул на касата.</p>" },
    { type: "product", id: 1, best_for: "подарък комплект", intro_html: "<p><strong>Готов подарък в кутия.</strong> Идва с две чаши за уиски, така че получателят отваря и веднага налива. 15 години в Solera бъчви дават мек, медено-плодов характер.</p>" },
    { type: "product", id: 2, best_for: "начинаещи", intro_html: "<p><strong>Мек вход в света на single malt.</strong> Цветни нотки на ябълка и ванилия, лесен за пиене дори от непривикнало небце. Speyside класика, която рядко разочарова.</p>" },
    { type: "product", id: 3, best_for: "ценители на шери", intro_html: "<p><strong>За тези, които обичат по-плътно.</strong> Шери-ориентиран профил със сушени плодове, канела и топъл дъбов финал, на цена под 35 евро.</p>" },
    { type: "section", heading: "Бюджет: колко да похарчите", html: "<p>За колега или познат <strong>30 до 50 евро</strong> стигат за впечатляваща бутилка. За близък човек или специален повод <strong>50 до 100 евро</strong> вече купуват истински премиум жест. Над 100 евро влизате в територията на колекционерските издания.</p>" },
    { type: "product", id: 4, best_for: "смели вкусове", intro_html: "<p><strong>За човека, който търси характер.</strong> Морска соленост и лек дим, в колекционерска бутилка от поредицата Game of Thrones.</p>" },
    { type: "section", heading: "Как да поднесете уиски подарък", html: "<p>Опаковката върши половината работа. Добавете два кристални тумблера или комплект ледени сфери и обикновената бутилка се превръща в цял ритуал. Кратка ръкописна картичка с повод за наздравица е дребен жест, който се помни.</p>" },
    {
      type: "recipe",
      name: "Олд Фешън",
      ingredients: "60 мл бърбън, 1 кубче захар, 2 драша ароматна горчилка, портокалова кора, голям леден куб",
      glass: "Рокс чаша",
      steps: [
        "Разтворете захарта с горчилката и капка вода на дъното на чашата.",
        "Добавете големия леден куб и бърбъна, разбъркайте около 20 секунди.",
        "Изстискайте портокаловата кора над чашата, за да освободите маслата, и я пуснете вътре.",
      ],
    },
    { type: "section", heading: "Чести грешки при избора", html: "<p>Три капана, в които купувачите падат най-често:</p><ul><li><strong>Гонене на възрастта.</strong> Стилът и марката значат повече за подарък от броя години на етикета.</li><li><strong>Прекалено специфичен вкус.</strong> Силно опушените, торфени уискита делят мненията рязко. Избягвайте ги, ако не познавате човека.</li><li><strong>Подценена опаковка.</strong> Тя е първото впечатление, а често и решаващото.</li></ul>" },
  ],
  faq: [
    { q: "Кое уиски е добър подарък за начинаещ?", a: "Мек единичен малц или японско уиски са по-достъпни за непривикнало небце и рядко разочароват." },
    { q: "Колко да похарча за уиски подарък?", a: "За добро впечатление са достатъчни 45 до 100 евро. Над 100 евро вече е премиум жест за специален повод." },
    { q: "Трябва ли подаръчна кутия?", a: "Да. Добрата опаковка вдига възприеманата стойност на подаръка и ви спестява опаковането." },
    { q: "Уиски или коняк за подарък?", a: "Уискито е по-универсално и разпознаваемо. Коняк подарете на човек, който вече знае, че го предпочита." },
  ],
  closing_html: "<p>Поръчайте до 15:00 и взимаме доставката за същия ден. Увиваме подаръка вместо вас, готово за поднасяне.</p>",
};

export async function GET() {
  const byId = new Map(products.map((p) => [p.id, p]));
  const { html, warnings, words } = renderArticle(doc, byId, {
    cluster: "Уиски",
    author: "Иван Петров",
    postType: "roundup",
    pubDate: "2026-06-14",
  });

  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  const types = ld ? [...ld[1].matchAll(/"@type":\s*"([^"]+)"/g)].map((m) => m[1]) : [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const ldPretty = ld ? esc(ld[1].trim()) : "(none)";

  const page = `<!doctype html><html lang="bg"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>DrinkBring · Преглед на статия</title>
<style>
  body{margin:0;background:#0c1018;color:#e7e9ee;font-family:ui-sans-serif,system-ui,"Segoe UI",Roboto,sans-serif;}
  .bar{padding:22px 28px;border-bottom:1px solid #1e2738;}
  .bar h1{margin:0 0 6px;font-size:20px;}
  .bar p{margin:0;color:#9aa3b2;font-size:14px;}
  .new{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;}
  .new span{font-size:12px;background:#12241a;color:#7fd1a8;border:1px solid #1e4533;padding:5px 11px;border-radius:999px;}
  .cols{display:grid;grid-template-columns:1fr 460px;gap:0;align-items:start;}
  @media(max-width:1100px){.cols{grid-template-columns:1fr;}}
  .article{background:#ffffff;padding:40px 24px 64px;min-height:100vh;}
  .side{position:sticky;top:0;max-height:100vh;overflow:auto;padding:20px 22px;border-left:1px solid #1e2738;background:#0e1422;}
  .side h2{font-size:13px;text-transform:uppercase;letter-spacing:.1em;color:#c79a52;margin:4px 0 10px;}
  .side .note{font-size:13px;color:#aab2c0;line-height:1.5;margin:0 0 14px;}
  .side pre{font-size:11.5px;line-height:1.45;color:#cfe3d6;background:#0a1019;border:1px solid #1e2738;border-radius:8px;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-word;}
  code.t{color:#9ec5ff;}
</style></head>
<body>
  <div class="bar">
    <h1>Преглед на статия · нов дизайн (локално, нищо не е публикувано)</h1>
    <p>~${words} думи · предупреждения: ${warnings.length ? esc(warnings.join(" · ")) : "няма"}</p>
    <div class="new">
      <span>★ Етикети „Най-добър за…“</span>
      <span>Съдържание с прескачане</span>
      <span>Блок „Защо да ни вярвате“</span>
      <span>Recipe schema (JSON-LD)</span>
    </div>
  </div>
  <div class="cols">
    <div class="article">${html}</div>
    <div class="side">
      <h2>JSON-LD schema в страницата</h2>
      <p class="note">Открити типове: <code class="t">${types.join(", ") || "няма"}</code>. Новото е <code class="t">Recipe</code>: прави статиите с рецепта подходящи за rich-резултати в Google (снимка + съставки). Звездички ще има, щом съберем реални оценки.</p>
      <pre>${ldPretty}</pre>
    </div>
  </div>
</body></html>`;

  return new NextResponse(page, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
