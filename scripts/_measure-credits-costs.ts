/**
 * Reality-check the credit prices with RANGES: hit the real Anthropic API with the
 * ACTUAL prompts (read from source) across several real products / topics, read the
 * exact usage, and report min/median/max per action vs RAW_USD.
 * gpt-image-2 ($0.165/img) and kie.ai ($0.03/img = 6 credits × $0.005) are verified
 * separately. Run: npx tsx scripts/_measure-credits-costs.ts
 */
import fs from "node:fs";
import path from "node:path";
import { buildSystemPrompt, buildUserBrief, type ShortlistProduct, type Season, type PostType } from "../src/lib/blog-standard";

const ROOT = process.cwd();
for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith("#") || !t.includes("=")) continue;
  const i = t.indexOf("=");
  if (!(t.slice(0, i).trim() in process.env)) process.env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
}
const KEY = process.env.ANTHROPIC_API_KEY!;

const IN_PER_M = 3, OUT_PER_M = 15, FX = 1.08, MARGIN = 0.15;
const usd = (i: number, o: number) => (i / 1e6) * IN_PER_M + (o / 1e6) * OUT_PER_M;
const eurPrice = (u: number) => Math.ceil((u / FX) * (1 + MARGIN) * 100) / 100;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const enrichSrc = fs.readFileSync(path.join(ROOT, "src/lib/ai-enrichment.ts"), "utf8");
const captionSrc = fs.readFileSync(path.join(ROOT, "src/lib/social-caption.ts"), "utf8");
const digestSrc = fs.readFileSync(path.join(ROOT, "src/lib/news-digest.ts"), "utf8");
const grab = (src: string, name: string) => src.match(new RegExp("const " + name + " = `([\\s\\S]*?)`;"))![1];
const DESC_SYS = grab(enrichSrc, "SYSTEM_PROMPT");
const REFINE_SYS = grab(enrichSrc, "REFINE_SYSTEM_PROMPT");
const CAP_SYS = `${grab(captionSrc, "SYSTEM_PREFIX")}\n\nФОРМАТ ЗА ТОЗИ КАНАЛ:\n${captionSrc.match(/instagram:\s*`([\s\S]*?)`,/)![1]}\n\n${grab(captionSrc, "SYSTEM_SUFFIX")}`;
const DIGEST_SYS = grab(digestSrc, "SYSTEM_PROMPT").replace('${DIGEST_CATEGORIES.join(" | ")}', "Пазар и тенденции | Конкуренция и търговия | Регулации и акцизи | Продукти и брандове");
const SB_SYS = "You are the creative director for DrinkBring, a premium Bulgarian online spirits retailer. You write short, cinematic 'origin story' scripts for single-product vertical videos (9:16). Tone: calm, warm, premium. Narration in spoken Bulgarian, image prompts in English.";

const PRODUCTS = [
  { name: "Strathmil 25", category: "Шотландско уиски", brand_name: "Strathmill", price: 899, currency: "EUR",
    description: "Уиски Strathmil 25 годишно шотландско уиски. Този 25-годишен Strathmill бележи първата поява на дестилерията в гамата за специални издания на Диаджио. Сингъл малцът отлежава четвърт век в американски дъб, което му придава сладък и кремообразен характер с тревистост." },
  { name: "Manzanos Castillo Collection", category: "Испанско червено вино", brand_name: "Manzanos", price: 12, currency: "EUR",
    description: "MANZANOS CASTILLO COLECCION, реколта 2013, червено вино от сортове Темпранийо, Гарнача, Грасиано и Каберне Совиньон, регион Навара, Испания. Manzanos Wines е основната марка на предприятието майка. От създаването си през 1890 година избата се развива с всяко следващо поколение." },
  { name: "Highland Queen 700 мл", category: "Шотландско уиски", brand_name: "Highland Queen", price: 18, currency: "EUR",
    description: "Уиски Highland Queen е шотландско blended уиски с над стогодишна експертиза. Марката предлага блендове в широка гама категории с акцент върху съотношението цена/качество. Базовата бутилка е началното издание, бюджетна алтернатива предимно за шотландския пазар." },
];

const descUser = (p: typeof PRODUCTS[0]) => `Продукт: ${p.name}\nБранд: ${p.brand_name}\nКатегория: ${p.category}\n\nТекущо описание — ИЗТОЧНИК НА ФАКТИ:\n${p.description}\n\nНапиши новото описание според структурата и правилата.`;
const refineUser = (p: typeof PRODUCTS[0]) => `Продукт: ${p.name}\nБранд: ${p.brand_name}\nКатегория: ${p.category}\n\nОписание за подобряване:\n${p.description}\n\nВърни подобрената версия според структурата и правилата.`;
const capUser = (p: typeof PRODUCTS[0]) => `Продукт: ${p.name}\nБранд: ${p.brand_name}\nКатегория: ${p.category}\nЦена: ${p.price} €\nКратко описание:\n${p.description}\n\nКанал: Instagram (Reel)\n\nНапиши текста на поста за това видео.`;
const sbUser = (p: typeof PRODUCTS[0]) => `Create a 6-beat origin-story video script for ${p.name} (${p.category}, ${p.brand_name}). Shop blurb: ${p.description}. Output STRICT JSON {"beats":[{"scene","vo","caption"}]}, 6 beats, last beat is the bottle reveal ending "Само в DrinkBring."`;

const digestItems = Array.from({ length: 55 }, (_, i) => ({ i, source: i % 2 ? "Regal.bg" : "TheSpiritsBusiness", lang: i % 2 ? "bg" : "en", published_at: "2026-06-20",
  title: i % 2 ? "Пазарът на премиум уиски в България расте с двуцифрен темп през 2026" : "Diageo reports shifting demand across single malt and agave categories",
  description: i % 2 ? "Търсенето на отлежали малцове и крафт джин се измества към по-високия ценови сегмент; акцизните промени влияят на маржовете в онлайн търговията." : "The group flagged premiumisation and inventory normalisation across European retail channels, with e-commerce taking share from on-trade." }));
const digestUser = `Днешните заглавия:\n${JSON.stringify(digestItems, null, 1)}`;

const season: Season = { key: "winter", label: "зима", types: ["Уиски", "Коняк", "Ром"], themes: "топли напитки, подаръци", occasions: "Коледа, подарък" };
const candidates: ShortlistProduct[] = [["Strathmil 25", "Уиски", 899], ["Highland Queen", "Уиски", 18], ["Glenfiddich 18", "Уиски", 145], ["Hennessy XO", "Коняк", 280], ["Diplomatico", "Ром", 65], ["Macallan 12", "Уиски", 120], ["Chivas 18", "Уиски", 95], ["Remy VSOP", "Коняк", 70], ["Zacapa 23", "Ром", 78], ["Talisker 10", "Уиски", 68], ["Courvoisier VS", "Коняк", 45], ["Havana 7", "Ром", 38]].map(([n, c, pr], id) => ({ id: id + 1, name: n as string, category: c as string, priceEur: pr as number, image: "x", url: "x" }));
const blogBriefs: { topic: string; keyword: string; type: PostType }[] = [
  { topic: "Най-добрите уискита за подарък 2026", keyword: "уиски за подарък", type: "roundup" },
  { topic: "Испански червени вина: ръководство", keyword: "испанско червено вино", type: "roundup" },
  { topic: "Коктейли с ром за лятото", keyword: "коктейли с ром", type: "recipe" },
];

async function ask(system: string, user: string, max_tokens: number) {
  const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens, system, messages: [{ role: "user", content: user }] }) });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { usage: { input_tokens: number; output_tokens: number } };
  return usd(j.usage.input_tokens, j.usage.output_tokens);
}

(async () => {
  const results: Record<string, number[]> = {};
  const sample = async (action: string, system: string, user: string, max: number) => {
    const u = await ask(system, user, max);
    (results[action] ??= []).push(u);
    process.stdout.write(`  ${action}: $${u.toFixed(4)}\n`);
  };
  for (const p of PRODUCTS) {
    console.log(`product: ${p.name}`);
    await sample("product.description", DESC_SYS, descUser(p), 1200);
    await sample("description.refine", REFINE_SYS, refineUser(p), 1200);
    await sample("social.caption", CAP_SYS, capUser(p), 600);
    await sample("video.storyboard", SB_SYS, sbUser(p), 2000);
  }
  console.log("digest x2");
  await sample("news.digest", DIGEST_SYS, digestUser, 4000);
  await sample("news.digest", DIGEST_SYS, digestUser, 4000);
  for (const b of blogBriefs) {
    console.log(`blog: ${b.topic}`);
    await sample("blog.generate", buildSystemPrompt(b.type), buildUserBrief({ ...b, author: "DrinkBring" }, season, candidates), 28000);
  }

  console.log("\n=== RANGES (USD) + median EUR price ===");
  console.log("action".padEnd(22), "n".padStart(2), "min".padStart(9), "median".padStart(9), "max".padStart(9), "€(med)".padStart(8));
  for (const [action, arr] of Object.entries(results)) {
    const med = median(arr);
    console.log(action.padEnd(22), String(arr.length).padStart(2),
      `$${Math.min(...arr).toFixed(4)}`.padStart(9), `$${med.toFixed(4)}`.padStart(9), `$${Math.max(...arr).toFixed(4)}`.padStart(9),
      `€${eurPrice(med).toFixed(2)}`.padStart(8));
  }
  const sbMed = median(results["video.storyboard"]);
  console.log(`\nvideo.generate = storyboard $${sbMed.toFixed(4)} + 6×kie $0.03 = $${(sbMed + 0.18).toFixed(3)} → €${eurPrice(sbMed + 0.18).toFixed(2)}`);
  console.log(`blog.image = 2×gpt-image-2 $0.165 + refs ~$0.05ea + extract ≈ $0.43 → €${eurPrice(0.43).toFixed(2)}`);
})().catch((e) => { console.error(e); process.exit(1); });
