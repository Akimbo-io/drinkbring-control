/**
 * Build a small, realistic test sheet for the „Качване на продукти от файл" flow.
 *
 *   node scripts/make-sample-sheet.mjs
 *
 * Mirrors the shape of Frina's real Microinvest export: a report title line above
 * the header row, Bulgarian headers, and the wine attribute columns the parser
 * folds into `specs`. Кодове are deliberately in a high, unused range so every
 * row parses as a genuinely NEW product (nothing matches the live shop), which is
 * the state you want for testing generation.
 */
import XLSX from "xlsx";
import fs from "node:fs";
import path from "node:path";

const HEADERS = [
  "Код",
  "Наименование",
  "Марка",
  "Категория",
  "Държава",
  "Регион",
  "Сорт грозде",
  "Реколта",
  "Обем",
  "Алкохол",
  "Количество",
  "Цена",
];

// [код, име, марка, категория, държава, регион, сорт, реколта, обем, алк, к-во, цена]
const PRODUCTS = [
  ["990101", "Aberlour 12 Double Cask Matured", "Aberlour", "Уиски", "Шотландия", "Speyside", "", "", "0.700", "40", 6, "62.90"],
  ["990102", "Beluga Noble", "Beluga", "Водка", "Русия", "", "", "", "0.700", "40", 12, "34.50"],
  ["990103", "Gordon's London Dry", "Gordon's", "Джин", "Англия", "", "", "", "0.700", "37.5", 20, "16.80"],
  ["990104", "Zacapa 23 Solera Gran Reserva", "Zacapa", "Ром", "Гватемала", "", "", "", "0.700", "40", 4, "58.40"],
  ["990105", "Manzanos Rioja Crianza", "Manzanos", "Червено", "Испания", "Rioja", "Tempranillo", "2021", "0.750", "13.5", 18, "11.20"],
  ["990106", "Le Petit Balthazar Chardonnay", "Le Petit Balthazar", "Бяло", "Франция", "Pays d'OC", "Chardonnay", "2024", "0.750", "12", 24, "7.40"],
  ["990107", "Пещерска Мускатова", "Пещера", "Ракия", "България", "", "Мускат", "", "0.700", "40", 30, "13.60"],
  ["990108", "Baileys Original Irish Cream", "Baileys", "Ликьор", "Ирландия", "", "", "", "1.000", "17", 15, "22.30"],
];

// Microinvest leads with a report title, so the parser's header-detection scan
// gets exercised too (it must NOT read this line as the header).
const matrix = [
  ["Справка количества на стоки — ШОУРУМ", "", "", "", "", "", "", "", "", "", "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", ""],
  HEADERS,
  ...PRODUCTS,
];

const ws = XLSX.utils.aoa_to_sheet(matrix);
ws["!cols"] = [
  { wch: 9 }, { wch: 38 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
  { wch: 14 }, { wch: 9 }, { wch: 8 }, { wch: 9 }, { wch: 11 }, { wch: 9 },
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, "Стоки");

const NAME = "Тестови продукти DrinkBring.xlsx";
const targets = [
  path.join(process.cwd(), "docs", "samples", NAME),
  path.join("C:", "Users", "babas", "Downloads", NAME),
];
for (const t of targets) {
  fs.mkdirSync(path.dirname(t), { recursive: true });
  XLSX.writeFile(wb, t);
  console.log(`✅ ${t}`);
}
console.log(`   ${PRODUCTS.length} продукта · Кодове 990101–990108 (нови, няма ги в магазина)`);
