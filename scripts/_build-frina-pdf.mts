/** Build the showcase HTML for Frina, images inlined. */
import fs from "node:fs";

const b64 = (p: string) => `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;

const PRODUCTS = [
  {
    name: "Bombay Sapphire",
    sub: "Джин · 700 ml",
    clean: ".out/PDF-gin-clean.png",
    brand: ".out/PDF-gin-brand.png",
    note: "Марката е извадена от самия етикет — короната, камеята и камъкът, точно както са на бутилката.",
  },
  {
    name: "Monkey Shoulder",
    sub: "Шотландско уиски · 700 ml",
    clean: ".out/PDF-monkey-clean.png",
    brand: ".out/PDF-monkey-brand.png",
    note: "Прозрачно стъкло с кехлибарено съдържание — отражението следва извивката на дъното, без ореол.",
  },
  {
    name: "Каменица",
    sub: "Бира · 500 ml",
    clean: ".out/PDF-kam-clean.png",
    brand: ".out/PDF-kam-brand.png",
    note: "Зелено стъкло с капки. Кадърът е от българска марка, значи и логото се намира лесно.",
  },
  {
    name: "Le Contesse Prosecco",
    sub: "Пенливо вино · 750 ml",
    clean: ".out/PDF-con-clean.png",
    brand: ".out/PDF-con-brand.png",
    note:
      "Тъмно стъкло, а изходната снимка носеше и собствена сянка — тя се маха, преди да се прави огледалото. " +
      "<b>Тук се вижда и границата:</b> намерената снимка е малката бутилка, не 750 ml. Обемът нарочно се маха от " +
      "търсенето, иначе резултатите падат много — значи размерът на бутилката не се контролира. При повечето продукти " +
      "форматите изглеждат еднакво; при пенливото не. За такива случаи се слага снимка на ръка.",
  },
];

const page = (inner: string, cls = "") => `<section class="page ${cls}">${inner}</section>`;

const cover = page(
  `
  <div class="cover">
    <p class="eyebrow">Drink Bring · каталог</p>
    <h1>Снимките на продуктите,<br>направени автоматично</h1>
    <p class="lede">
      За всеки продукт се правят два кадъра: <b>самият продукт</b> върху бяло, с
      отражение като на нашите снимки, и <b>марката</b> на производителя.
      Без ръчна обработка — от името на продукта до готовите файлове.
    </p>
    <div class="rule"></div>
    <p class="foot">Четири продукта от четири различни категории, по-нататък в този документ.</p>
  </div>`,
  "cover-page",
);

const how = page(`
  <h2>Как става</h2>
  <ol class="steps">
    <li>
      <span class="n">1</span>
      <div>
        <h3>Намираме снимка на продукта</h3>
        <p>Търси се по име и категория. Кадрите от фотобанки се пропускат — те
        носят воден знак и не са наши, за да ги ползваме.</p>
      </div>
    </li>
    <li>
      <span class="n">2</span>
      <div>
        <h3>Изчистваме фона и стъпваме бутилката</h3>
        <p>Фонът става чисто бял. Ако в снимката има сянка, тя се маха. Бутилката
        стъпва на същите две линии, на които стъпват и нашите снимки — затова
        целият каталог изглежда като комплект.</p>
      </div>
    </li>
    <li>
      <span class="n">3</span>
      <div>
        <h3>Слагаме отражението и стикера</h3>
        <p>Отражението тръгва точно оттам, откъдето свършва бутилката, и затихва
        меко. Стикерът на магазина отива долу вдясно.</p>
      </div>
    </li>
    <li>
      <span class="n">4</span>
      <div>
        <h3>Правим и кадъра на марката</h3>
        <p>Първо се търси истинското лого на производителя. Ако го няма чисто,
        марката се вади от самия етикет на бутилката. На този кадър няма наш
        стикер — той е за тяхната марка.</p>
      </div>
    </li>
  </ol>
  <div class="strip">
    ${PRODUCTS.map((p) => `<img src="${b64(p.clean)}" alt="${p.name}">`).join("")}
  </div>
  <p class="stripcap">Четирите продукта от следващите страници.</p>
`);

const productPages = PRODUCTS.map((p) =>
  page(`
  <header class="ph">
    <h2>${p.name}</h2>
    <p class="sub">${p.sub}</p>
  </header>
  <div class="pair">
    <figure>
      <img src="${b64(p.clean)}" alt="${p.name}">
      <figcaption>Продукт</figcaption>
    </figure>
    <figure>
      <img src="${b64(p.brand)}" alt="${p.name} — марка">
      <figcaption>Марка</figcaption>
    </figure>
  </div>
  <p class="note">${p.note}</p>
`),
).join("\n");

const html = `<!doctype html>
<html lang="bg"><head><meta charset="utf-8"><title>Drink Bring — снимки на продуктите</title>
<style>
  /* Landscape: the two slides are squares shown side by side, and on portrait
     A4 that left half the sheet empty. */
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: #fff; color: #17130F;
    font: 400 11pt/1.5 "Segoe UI", system-ui, sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .page {
    width: 297mm; height: 210mm; padding: 14mm 16mm;
    page-break-after: always; position: relative; overflow: hidden;
    background: #FBF8F3;
    display: flex; flex-direction: column;
  }
  .page:last-child { page-break-after: auto; }

  .cover-page { background: #17130F; color: #F4EFE7; }
  .cover { height: 100%; display: flex; flex-direction: column; justify-content: center; }
  .eyebrow {
    font-size: 9.5pt; letter-spacing: .22em; text-transform: uppercase;
    color: #E4703A; margin: 0 0 10mm; font-weight: 700;
  }
  h1 {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 32pt; line-height: 1.12; margin: 0 0 7mm; font-weight: 400;
    letter-spacing: -.01em;
  }
  .lede { font-size: 12.5pt; max-width: 130mm; color: #CFC5B8; margin: 0; }
  .lede b { color: #F4EFE7; font-weight: 600; }
  .rule { width: 30mm; height: 2px; background: #E4703A; margin: 12mm 0 6mm; }
  .foot { font-size: 10pt; color: #8C8175; margin: 0; }

  h2 {
    font-family: Georgia, serif; font-size: 22pt; font-weight: 400;
    margin: 0 0 2mm; letter-spacing: -.01em;
  }
  .sub { margin: 0; color: #7C7268; font-size: 11pt; }

  .steps { list-style: none; margin: 6mm 0 0; padding: 0;
    display: grid; grid-template-columns: 1fr 1fr; gap: 7mm 12mm; }
  .steps li { display: flex; gap: 6mm; align-items: flex-start; }
  .n {
    font-family: Georgia, serif; font-size: 20pt; color: #E4703A;
    line-height: 1; min-width: 10mm;
  }
  .steps h3 { margin: 0 0 1.5mm; font-size: 13pt; font-weight: 600; }
  .steps p { margin: 0; color: #5A5248; font-size: 11pt; }

  .strip { display: flex; gap: 5mm; margin-top: auto; }
  .strip img {
    flex: 1; width: 0; height: auto; border: 1px solid #E4DCD0;
    border-radius: 2mm; background: #fff;
  }
  .stripcap { margin: 3mm 0 0; font-size: 9pt; color: #9C9084; }

  /* The images drive the page: they take the height that is left, and the
     caption/note sit under them. */
  .ph { margin-bottom: 5mm; flex: 0 0 auto; }
  .pair { display: flex; gap: 6mm; flex: 1 1 auto; min-height: 0; align-items: flex-start; }
  .pair figure {
    margin: 0; flex: 1; display: flex; flex-direction: column; min-height: 0; height: 100%;
  }
  .pair img {
    flex: 1 1 auto; min-height: 0; width: 100%; object-fit: contain; display: block;
    border: 1px solid #E4DCD0; border-radius: 3mm; background: #fff;
  }
  .pair figcaption {
    margin-top: 2.5mm; flex: 0 0 auto; font-size: 8.5pt; letter-spacing: .12em;
    text-transform: uppercase; color: #9C7C3C; font-weight: 700;
  }
  .note {
    margin: 5mm 0 0; padding: 4mm 5mm; border-left: 2px solid #E4703A;
    background: #fff; color: #5A5248; font-size: 10pt; flex: 0 0 auto;
  }
</style></head><body>
${cover}
${how}
${productPages}
</body></html>`;

const out = process.argv[2];
fs.writeFileSync(out, html);
console.log(`${out} ${(html.length / 1024 / 1024).toFixed(1)} MB`);
