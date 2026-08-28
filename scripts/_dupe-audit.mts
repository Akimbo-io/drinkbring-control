/**
 * Catalog duplicate audit — for handing to Frina to review "real" duplicates.
 * Pulls the LIVE CloudCart catalog (products + variants) and reports:
 *   1) Duplicate product NAMES (case-insensitive, whitespace-normalized).
 *   2) Duplicate SKUs / Код (same code on two+ variants).
 * SKU lives on the VARIANT, not the product (Frina's Microinvest КОД).
 * Writes a markdown report + a JSON dump.
 *
 *   npx tsx scripts/_dupe-audit.mts
 */
import fs from "node:fs";
import path from "node:path";

// --- load .env (same idiom as the other scripts) ---
for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("="); if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim(); if (!process.env[k]) process.env[k] = line.slice(i + 1).trim();
}
const BASE = (process.env.CLOUDCART_API_BASE || "").replace(/\/+$/, "");
const KEY = process.env.CLOUDCART_API_KEY || "";
if (!BASE || !KEY) { console.error("Missing CLOUDCART_API_BASE / CLOUDCART_API_KEY"); process.exit(1); }

const headers = { "X-CloudCart-ApiKey": KEY, Accept: "application/vnd.api+json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Res<A> = { data: { id: string; attributes: A }[]; meta?: { page?: { "last-page"?: number } } };

async function getJSON<A>(url: string): Promise<Res<A>> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429) { await sleep(2000 * attempt); continue; }
    if (!res.ok) throw new Error(`CloudCart ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return (await res.json()) as Res<A>;
  }
  throw new Error("CloudCart: too many 429s");
}

/** Page through a JSON:API list endpoint, gathering every row. */
async function pageAll<A>(endpoint: string, tag: string): Promise<{ id: string; attributes: A }[]> {
  const out: { id: string; attributes: A }[] = [];
  for (let page = 1; page <= 120; page++) {
    const j = await getJSON<A>(`${BASE}/${endpoint}?page%5Bsize%5D=100&page%5Bnumber%5D=${page}`);
    out.push(...j.data);
    const last = j.meta?.page?.["last-page"] ?? 1;
    process.stdout.write(`\r${tag}: page ${page}/${last} (${out.length} rows)   `);
    if (page >= last || j.data.length === 0) break;
    await sleep(120);
  }
  process.stdout.write("\n");
  return out;
}

type ProdAttrs = {
  name: string; url_handle: string; price_from: number | null;
  active: "yes" | "no"; is_hidden: 0 | 1; draft: "yes" | "no"; deleted_at: string | null;
};
type VarAttrs = { sku: string | null; price: number | null; quantity: number | null; item_id: number | null };

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const eur = (c: number | null | undefined) => (c == null ? "—" : (c / 100).toFixed(2) + " €");

(async () => {
  const rawProds = await pageAll<ProdAttrs>("products", "products");
  const rawVars = await pageAll<VarAttrs>("variants", "variants");

  // --- keep only non-deleted products; index by id ---
  const products = rawProds
    .filter((p) => !p.attributes.deleted_at)
    .map((p) => ({
      id: Number(p.id),
      name: p.attributes.name ?? "",
      handle: p.attributes.url_handle ?? "",
      price: p.attributes.price_from,
      status:
        p.attributes.active === "no" ? "неактивен"
        : p.attributes.draft === "yes" ? "чернова"
        : p.attributes.is_hidden ? "скрит"
        : "активен",
    }));
  const byId = new Map(products.map((p) => [p.id, p]));
  const url = (h: string) => (h ? `https://drinkbring.com/product/${h}` : "");

  // --- collect variant SKUs per product + per code ---
  const varsByProduct = new Map<number, VarAttrs[]>();
  const bySku = new Map<string, { sku: string; productId: number | null; price: number | null; qty: number | null }[]>();
  for (const v of rawVars) {
    const a = v.attributes;
    const pid = a.item_id != null ? Number(a.item_id) : null;
    if (pid != null) { (varsByProduct.get(pid) ?? varsByProduct.set(pid, []).get(pid)!).push(a); }
    const sku = (a.sku ?? "").toString().trim();
    if (!sku) continue;
    const arr = bySku.get(sku) ?? bySku.set(sku, []).get(sku)!;
    arr.push({ sku, productId: pid, price: a.price, qty: a.quantity });
  }
  const skuOf = (pid: number) =>
    (varsByProduct.get(pid) ?? []).map((v) => (v.sku ?? "").trim()).filter(Boolean).join(", ") || "—";

  // === 1) DUPLICATE NAMES (across non-deleted products) ===
  const nameGroups = new Map<string, typeof products>();
  for (const p of products) {
    if (!p.name.trim()) continue;
    const k = norm(p.name);
    (nameGroups.get(k) ?? nameGroups.set(k, []).get(k)!).push(p);
  }
  const dupeNames = [...nameGroups.values()]
    .filter((g) => g.length > 1)
    .sort((a, b) => b.length - a.length || a[0].name.localeCompare(b[0].name, "bg"));

  // === 2) DUPLICATE SKUs (same Код on 2+ variants) ===
  const dupeSkus = [...bySku.values()]
    .filter((g) => g.length > 1)
    // only flag when the reused code sits on MORE THAN ONE distinct product,
    // or is duplicated with no product link — same-product size variants are fine.
    .filter((g) => new Set(g.map((x) => x.productId)).size > 1 || g.some((x) => x.productId == null))
    .sort((a, b) => b.length - a.length);

  // --- report ---
  const L: string[] = [];
  L.push(`# Каталог DrinkBring — възможни дубликати`);
  L.push(``);
  L.push(`Проверени: **${products.length}** активни/качени продукта, **${rawVars.length}** варианта (кодове).`);
  L.push(`Дублирани имена: **${dupeNames.length}** групи · Дублирани кодове (Код): **${dupeSkus.length}** групи.`);
  L.push(`_Списъкът е за преглед — потвърдете кои са истински дубликати._`);
  L.push(``);

  L.push(`## 1) Еднакви имена (${dupeNames.length} групи)`);
  if (!dupeNames.length) L.push(`_Няма._`);
  for (const g of dupeNames) {
    L.push(``);
    L.push(`### „${g[0].name}" — ${g.length} продукта`);
    L.push(`| ID | Код | Цена | Статус | Линк |`);
    L.push(`|---|---|---|---|---|`);
    for (const p of g) L.push(`| ${p.id} | ${skuOf(p.id)} | ${eur(p.price)} | ${p.status} | ${url(p.handle)} |`);
  }
  L.push(``);

  L.push(`## 2) Еднакви кодове (Код) на различни продукти (${dupeSkus.length} групи)`);
  if (!dupeSkus.length) L.push(`_Няма._`);
  for (const g of dupeSkus) {
    L.push(``);
    L.push(`### Код ${g[0].sku} — ${g.length} варианта`);
    L.push(`| ID продукт | Име | Цена | Статус | Линк |`);
    L.push(`|---|---|---|---|---|`);
    for (const v of g) {
      const p = v.productId != null ? byId.get(v.productId) : null;
      L.push(`| ${v.productId ?? "?"} | ${p?.name ?? "(няма/изтрит)"} | ${eur(v.price)} | ${p?.status ?? "—"} | ${p ? url(p.handle) : ""} |`);
    }
  }

  const outDir = process.argv[2] || ".";
  const md = path.join(outDir, "catalog-duplicates.md");
  fs.writeFileSync(md, L.join("\n"));
  fs.writeFileSync(path.join(outDir, "catalog-duplicates.json"), JSON.stringify({ dupeNames, dupeSkus }, null, 2));

  // --- shareable HTML report (for forwarding to Frina) ---
  const esc = (s: unknown) =>
    String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
  const statusClass: Record<string, string> = { "активен": "ok", "неактивен": "off", "скрит": "off", "чернова": "warn" };
  const pill = (s: string) => `<span class="pill ${statusClass[s] ?? "off"}">${esc(s)}</span>`;
  const link = (h: string) =>
    h ? `<a class="open" href="https://drinkbring.com/product/${esc(h)}" target="_blank" rel="noopener">Отвори ↗</a>` : "—";
  const copyTag = (h: string) => (/copy/i.test(h) ? ` <span class="tag">копие в адреса</span>` : "");

  const nameCards = dupeNames.map((g) => {
    const search = esc(g.map((p) => `${p.name} ${skuOf(p.id)} ${p.id}`).join(" ").toLowerCase());
    const rows = g.map((p) => `
      <tr>
        <td class="mono">${p.id}</td>
        <td>${esc(p.name)}${copyTag(p.handle)}</td>
        <td class="mono">${esc(skuOf(p.id))}</td>
        <td class="num">${esc(eur(p.price))}</td>
        <td>${pill(p.status)}</td>
        <td>${link(p.handle)}</td>
      </tr>`).join("");
    return `<article class="grp" data-search="${search}">
      <div class="grp-head"><h3>${esc(g[0].name)}</h3><span class="count">${g.length} продукта</span></div>
      <div class="scroll"><table>
        <thead><tr><th>ID</th><th>Име</th><th>Код</th><th class="num">Цена</th><th>Статус</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
    </article>`;
  }).join("\n");

  const codeCards = dupeSkus.map((g) => {
    const mem = g.map((v) => {
      const p = v.productId != null ? byId.get(v.productId) : null;
      return { id: v.productId, name: p?.name ?? "(няма / изтрит)", handle: p?.handle ?? "", price: v.price, status: p?.status ?? "—" };
    });
    const search = esc((g[0].sku + " " + mem.map((m) => `${m.name} ${m.id}`).join(" ")).toLowerCase());
    const rows = mem.map((m) => `
      <tr>
        <td class="mono">${esc(m.id ?? "?")}</td>
        <td>${esc(m.name)}${copyTag(m.handle)}</td>
        <td class="num">${esc(eur(m.price))}</td>
        <td>${m.status === "—" ? "—" : pill(m.status)}</td>
        <td>${link(m.handle)}</td>
      </tr>`).join("");
    return `<article class="grp" data-search="${search}">
      <div class="grp-head"><h3><span class="klabel">Код</span> <span class="mono kcode">${esc(g[0].sku)}</span></h3><span class="count">${g.length} продукта</span></div>
      <div class="scroll"><table>
        <thead><tr><th>ID</th><th>Продукт</th><th class="num">Цена</th><th>Статус</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
    </article>`;
  }).join("\n");

  const today = new Date().toLocaleDateString("bg-BG", { day: "numeric", month: "long", year: "numeric" });
  const html = `<title>DrinkBring · Възможни дубликати в каталога</title>
<style>
  :root{
    --paper:#FBF8F2; --surface:#FFFFFF; --ink:#221C16; --muted:#7C7266; --line:#E9E1D4;
    --accent:#A25D22; --accent-soft:#F1E4D2; --code:#3B6B6A; --code-soft:#E1ECEA;
    --ok:#4C7A3F; --ok-soft:#E7EFE0; --warn:#94661C; --warn-soft:#F4E8CE; --off:#8A8075; --off-soft:#ECE6DD;
    --shadow:0 1px 2px rgba(40,30,20,.05),0 6px 20px rgba(40,30,20,.05);
  }
  @media (prefers-color-scheme:dark){:root{
    --paper:#141110; --surface:#1C1714; --ink:#EFE7DC; --muted:#A69B8C; --line:#2E2721;
    --accent:#DB9A54; --accent-soft:#3A2A17; --code:#74B6B2; --code-soft:#182827;
    --ok:#8FC07E; --ok-soft:#1D2917; --warn:#D9A85A; --warn-soft:#31260F; --off:#9C9184; --off-soft:#262019;
  }}
  :root[data-theme="light"]{
    --paper:#FBF8F2; --surface:#FFFFFF; --ink:#221C16; --muted:#7C7266; --line:#E9E1D4;
    --accent:#A25D22; --accent-soft:#F1E4D2; --code:#3B6B6A; --code-soft:#E1ECEA;
    --ok:#4C7A3F; --ok-soft:#E7EFE0; --warn:#94661C; --warn-soft:#F4E8CE; --off:#8A8075; --off-soft:#ECE6DD;
  }
  :root[data-theme="dark"]{
    --paper:#141110; --surface:#1C1714; --ink:#EFE7DC; --muted:#A69B8C; --line:#2E2721;
    --accent:#DB9A54; --accent-soft:#3A2A17; --code:#74B6B2; --code-soft:#182827;
    --ok:#8FC07E; --ok-soft:#1D2917; --warn:#D9A85A; --warn-soft:#31260F; --off:#9C9184; --off-soft:#262019;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--paper);color:var(--ink);
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
    line-height:1.5;-webkit-font-smoothing:antialiased}
  .mono{font-family:ui-monospace,"SF Mono","Cascadia Code",Consolas,"Liberation Mono",monospace;
    font-variant-numeric:tabular-nums}
  .wrap{max-width:1000px;margin:0 auto;padding:0 20px}
  header{border-bottom:1px solid var(--line);background:
    linear-gradient(180deg,var(--accent-soft),transparent 70%),var(--paper)}
  .eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);font-weight:700;margin:28px 0 6px}
  h1{font-size:clamp(26px,4.5vw,40px);line-height:1.08;margin:0 0 10px;font-weight:800;letter-spacing:-.02em;text-wrap:balance}
  .lede{color:var(--muted);max-width:60ch;margin:0 0 18px}
  .stats{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 26px}
  .stat{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;box-shadow:var(--shadow)}
  .stat b{display:block;font-size:24px;font-weight:800;letter-spacing:-.01em}
  .stat span{font-size:12.5px;color:var(--muted)}
  nav{position:sticky;top:0;z-index:5;background:color-mix(in oklab,var(--paper) 88%,transparent);
    backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
  .navrow{display:flex;gap:8px;align-items:center;padding:10px 0;flex-wrap:wrap}
  .navrow a{text-decoration:none;color:var(--ink);font-weight:600;font-size:14px;padding:7px 13px;border-radius:9px;border:1px solid var(--line);background:var(--surface)}
  .navrow a:hover{border-color:var(--accent)}
  .navrow a .c{color:var(--muted);font-weight:700}
  #q{margin-left:auto;flex:1;min-width:180px;max-width:340px;padding:9px 13px;border-radius:9px;border:1px solid var(--line);
    background:var(--surface);color:var(--ink);font-size:15px;font-family:inherit}
  #q:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:var(--accent)}
  section{padding:30px 0 8px}
  .sec-head{display:flex;align-items:baseline;gap:12px;margin-bottom:6px}
  .sec-head h2{font-size:22px;margin:0;font-weight:800;letter-spacing:-.01em}
  .sec-head .n{font-weight:800;color:var(--accent)}
  #codes .sec-head .n{color:var(--code)}
  .note{color:var(--muted);max-width:66ch;margin:0 0 22px;font-size:14.5px;
    border-left:3px solid var(--accent);padding:8px 0 8px 14px;background:linear-gradient(90deg,var(--accent-soft),transparent 80%)}
  #codes .note{border-left-color:var(--code);background:linear-gradient(90deg,var(--code-soft),transparent 80%)}
  .grp{background:var(--surface);border:1px solid var(--line);border-radius:14px;margin:0 0 14px;box-shadow:var(--shadow);overflow:hidden}
  .grp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 18px;border-bottom:1px solid var(--line);
    background:linear-gradient(180deg,color-mix(in oklab,var(--accent-soft) 55%,transparent),transparent)}
  #codes .grp-head{background:linear-gradient(180deg,color-mix(in oklab,var(--code-soft) 60%,transparent),transparent)}
  .grp-head h3{margin:0;font-size:16.5px;font-weight:700;letter-spacing:-.01em}
  .klabel{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--code);font-weight:700;vertical-align:1px}
  .kcode{font-size:17px;font-weight:700}
  .count{font-size:12.5px;color:var(--muted);white-space:nowrap;font-weight:600}
  .scroll{overflow-x:auto}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{text-align:left;padding:10px 18px;border-bottom:1px solid var(--line);vertical-align:middle}
  tbody tr:last-child td{border-bottom:none}
  th{font-size:11.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);font-weight:700}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .pill{display:inline-block;font-size:11.5px;font-weight:700;padding:2.5px 9px;border-radius:999px;white-space:nowrap}
  .pill.ok{background:var(--ok-soft);color:var(--ok)}
  .pill.warn{background:var(--warn-soft);color:var(--warn)}
  .pill.off{background:var(--off-soft);color:var(--off)}
  .tag{display:inline-block;font-size:11px;font-weight:700;color:var(--warn);background:var(--warn-soft);padding:1px 7px;border-radius:6px;margin-left:6px}
  .open{color:var(--accent);text-decoration:none;font-weight:600;white-space:nowrap}
  .open:hover{text-decoration:underline}
  .empty{display:none;color:var(--muted);padding:20px;text-align:center}
  footer{color:var(--muted);font-size:13px;padding:34px 0 50px;border-top:1px solid var(--line);margin-top:20px}
  @media (max-width:560px){th,td{padding:9px 12px}.wrap{padding:0 14px}}
  @media print{
    body{background:#fff}
    nav{position:static;backdrop-filter:none}
    #q{display:none}
    header{background:var(--accent-soft)}
    .grp{break-inside:avoid;page-break-inside:avoid;box-shadow:none}
    section{break-before:auto}
    a.open{color:var(--accent);text-decoration:underline}
    footer{page-break-before:avoid}
  }
</style>
<header><div class="wrap">
  <div class="eyebrow">DrinkBring · Одит на каталога</div>
  <h1>Възможни дубликати за преглед</h1>
  <p class="lede">Прегледахме всичките ${products.length} качени продукта и намерихме два вида съвпадения. Това е списък за проверка, не за автоматично изтриване, отвори всеки и потвърди кои са наистина дубликати.</p>
  <div class="stats">
    <div class="stat"><b>${products.length}</b><span>проверени продукта</span></div>
    <div class="stat"><b>${dupeNames.length}</b><span>групи с еднакво име</span></div>
    <div class="stat"><b>${dupeSkus.length}</b><span>групи със споделен код</span></div>
  </div>
</div></header>
<nav><div class="wrap navrow">
  <a href="#names">Еднакви имена <span class="c">${dupeNames.length}</span></a>
  <a href="#codes">Споделени кодове <span class="c">${dupeSkus.length}</span></a>
  <input id="q" type="search" placeholder="Търси по име, код или ID…" aria-label="Търсене">
</div></nav>
<main class="wrap">
  <section id="names">
    <div class="sec-head"><h2>Еднакви имена</h2><span class="n">${dupeNames.length} групи</span></div>
    <p class="note">Един и същ продукт изглежда качен повече от веднъж. Често единият е клонинг (виж етикета „копие в адреса"). Внимание: понякога имената съвпадат, но продуктите са различни, различен обем или реколта, затова отвори и виж.</p>
    ${nameCards}
  </section>
  <section id="codes">
    <div class="sec-head"><h2>Споделени кодове (Код)</h2><span class="n">${dupeSkus.length} групи</span></div>
    <p class="note">Различни продукти носят един и същ Микроинвест код. Кодът трябва да е уникален, споделен код обърква цените и наличностите между тези продукти. Код „0" означава липсващ код.</p>
    ${codeCards}
  </section>
  <p class="empty" id="empty">Няма съвпадение за търсенето.</p>
</main>
<footer><div class="wrap">Проверено на ${today} · източник: живият каталог на drinkbring.com</div></footer>
<script>
  const q=document.getElementById('q'),grps=[...document.querySelectorAll('.grp')],empty=document.getElementById('empty');
  q.addEventListener('input',()=>{const t=q.value.trim().toLowerCase();let vis=0;
    for(const g of grps){const hit=!t||g.dataset.search.includes(t);g.style.display=hit?'':'none';if(hit)vis++;}
    for(const s of document.querySelectorAll('section'))s.style.display=[...s.querySelectorAll('.grp')].some(g=>g.style.display!=='none')?'':'none';
    empty.style.display=vis?'none':'block';});
</script>`;
  fs.writeFileSync(path.join(outDir, "catalog-duplicates.html"), html);

  console.log(`\n=== SUMMARY ===`);
  console.log(`products (non-deleted): ${products.length}`);
  console.log(`variants: ${rawVars.length}`);
  console.log(`duplicate-name groups: ${dupeNames.length}`);
  console.log(`duplicate-SKU groups (cross-product): ${dupeSkus.length}`);
  console.log(`\nreport → ${md}`);
})();
