/**
 * XLS / XLSX product sheet parser.
 *
 * Auto-detects Bulgarian and English column headers. Returns normalised rows
 * ready to feed into the AI enrichment pipeline.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require("xlsx") as typeof import("xlsx");

export type SheetRow = {
  name: string;
  sku: string | null;
  category: string | null;
  brand: string | null;
  /** Price in EUR (parsed from the sheet value, null if missing/invalid). */
  price: number | null;
  /** Stock quantity from the sheet (Microinvest „Количество“), integer. Null
   *  when the sheet has no quantity column. Ignored by the create flow; read by
   *  the reconcile report to compare against live CloudCart stock. */
  quantity: number | null;
  /** Original description from sheet (if any). */
  description: string | null;
  /** Country of origin (e.g. "Франция") when the sheet carries it. Feeds the
   *  category resolver (Френско бяло вино) and is listed in `specs`. */
  country: string | null;
  /** Bottle volume token exactly as written ("0.750", "1.500", "6х0.750").
   *  Used to disambiguate duplicate names (magnum vs standard bottle). */
  volume: string | null;
  /** Extra sheet attributes (region, country, grape, vintage, volume, ABV)
   *  folded into one human-readable line and handed to the description AI as its
   *  fact source, so the copy stays accurate. Null when the sheet carries none. */
  specs: string | null;
};

// Header keyword lists — partial match, case-insensitive
// „име“: the header Frina's cigar stock sheet uses (налични пури.xlsx, 2026-07).
const NAME_KEYS = ["наименование", "име", "продукт", "стока", "артикул", "name", "product", "title"];
const SKU_KEYS = ["sku", "баркод", "barcode", "код", "арт", "ref"];
// "вид"/"тип" added so a wine offer's type column (Бяло / Червено / Розе /
// Спуманте…) is read as the category, which drives the wine-aware resolver.
const CATEGORY_KEYS = ["категория", "category", "кат", "група", "group", "вид", "тип"];
const BRAND_KEYS = ["марка", "производител", "бранд", "vendor", "brand"];
const PRICE_KEYS = ["цена", "price", "цена без", "цена с"];
const DESC_KEYS = ["описание", "description", "текст", "text"];
// Stock quantity (Microinvest „Количество 'ШОУРУМ'“). Kept away from the wine
// attribute columns — it's a core field the reconcile report reads.
const QTY_KEYS = ["количество", "наличност", "наличн", "quantity", "qty", "склад", "бройк"];

// Optional wine/attribute columns. Never required and never block a parse — when
// present they're folded into `specs` (the AI fact source); `country` also feeds
// the category resolver. Kept apart from the 6 primary fields above.
const REGION_KEYS = ["регион", "аос", "aoc", "aop", "appellation", "район"];
const COUNTRY_KEYS = ["държава", "страна", "country", "произход"];
const GRAPE_KEYS = ["сорт", "грозде", "grape", "сепаж"];
const VINTAGE_KEYS = ["реколта", "рек", "vintage", "годин"];
const VOLUME_KEYS = ["обем", "разфасовка", "volume", "капацитет"];
const ABV_KEYS = ["алк", "градус", "abv"];

// Optional cigar/tobacco columns — folded into `specs` exactly like the wine
// attributes above, so a cigar sheet enriches the AI fact source without any
// special-casing. Kept narrow so they can't collide with the wine keys (no
// "капа" → "капацитет", no "разфас" → "разфасовка").
const FORMAT_KEYS = ["формат", "витола", "vitola", "format"];
const WRAPPER_KEYS = ["обвивка", "wrapper"];
const STRENGTH_KEYS = ["сила", "интензитет", "strength", "тяло"];
const PACK_KEYS = ["опаковка", "pack"];
/** Cigar vitolas and wrappers a sheet may put in a „вид“ column (Latin or Cyrillic). */
const CIGAR_VITOLA_RE =
  /^(torpedo|toro|robusto|corona|half corona|petit corona|churchill|gordo|lancero|perfecto|belicoso|piramide|medio|maduro|corojo|habano|claro|oscuro|торпедо|торо|робусто|корона|чърчил|мадуро|корохо)$/i;

const ALL_KEYS = [
  ...NAME_KEYS, ...SKU_KEYS, ...CATEGORY_KEYS, ...BRAND_KEYS, ...PRICE_KEYS, ...DESC_KEYS, ...QTY_KEYS,
  ...REGION_KEYS, ...COUNTRY_KEYS, ...GRAPE_KEYS, ...VINTAGE_KEYS, ...VOLUME_KEYS, ...ABV_KEYS,
  ...FORMAT_KEYS, ...WRAPPER_KEYS, ...STRENGTH_KEYS, ...PACK_KEYS,
];

function match(header: string, keys: string[]): boolean {
  const h = header.toLowerCase().trim();
  return keys.some((k) => h.includes(k));
}

function findCol(headers: string[], keys: string[]): string | null {
  return headers.find((h) => match(h, keys)) ?? null;
}

function parsePrice(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = parseFloat(String(raw).replace(",", ".").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Whole-unit stock count. Unlike price, 0 is a valid, meaningful value (it is
 *  exactly the "out of stock" case the reconcile looks for), so only a
 *  blank/non-numeric cell yields null. */
function parseQty(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  // Real numbers (how Microinvest .xls cells arrive) are rounded, never
  // stripped: the old digits-only strip read 2.5 as 25.
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw) : null;
  const s = String(raw).replace(/\s/g, "");
  // "2,5" / "3.00" is a decimal; anything else keeps the digits-only read
  // (so a "1,234" thousands-separated text cell is still 1234).
  const dec = s.match(/^(-?\d+)[.,](\d{1,2})$/);
  const n = dec ? parseFloat(`${dec[1]}.${dec[2]}`) : parseInt(s.replace(/[^0-9-]/g, ""), 10);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Render a sheet volume token as a tidy Bulgarian label:
 *   "0.750" → "0,75 л" · "1.500" → "1,5 л" · "6х0.750" → "6 × 0,75 л".
 * Non-numeric values are returned trimmed so odd entries still read sensibly.
 */
function formatVolume(raw: string): string {
  const v = String(raw).trim();
  if (!v) return "";
  const pack = v.match(/^(\d+)\s*[хx*]\s*(.+)$/i); // case-pack like "6х0.750"
  if (pack) return `${pack[1]} × ${formatVolume(pack[2])}`;
  const n = parseFloat(v.replace(",", "."));
  if (!Number.isFinite(n)) return v;
  return `${n.toString().replace(".", ",")} л`;
}

export type ParseResult = {
  rows: SheetRow[];
  /** Detected column mapping for the preview. */
  mapping: {
    name: string | null;
    sku: string | null;
    category: string | null;
    brand: string | null;
    price: string | null;
    description: string | null;
  };
};

export function parseSheetBuffer(buf: Buffer): ParseResult {
  const wb = XLSX.read(buf, { type: "buffer" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error("Файлът не съдържа листове.");

  const ws = wb.Sheets[sheetName];

  // Files often carry a report title above the real header row (e.g. Microinvest
  // exports lead with a merged "Справка количества на стоки" line), so scan the
  // first rows and pick the one that looks most like a header — the row with the
  // most keyword hits wins, which is robust to a stray keyword in a title line.
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" }) as string[][];
  let headerRowIndex = 0;
  let bestScore = 0;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const rowLower = matrix[i].map((c) => String(c ?? "").toLowerCase().trim());
    const score = ALL_KEYS.filter((k) => rowLower.some((h) => h.includes(k))).length;
    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = i;
    }
  }

  // `sheet_to_json({header:1})` indexes rows relative to the worksheet's used
  // range, but `sheet_to_json({range})` expects an ABSOLUTE 0-based row. When a
  // sheet's data doesn't begin at row 1 (Microinvest exports start at A2), those
  // two differ by the range's start row — bridge them, or the title row gets
  // mis-read as the header (the "__EMPTY, __EMPTY_1, …" columns bug).
  const sheetStartRow = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r : 0;

  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
    defval: "",
    raw: true,
    range: sheetStartRow + headerRowIndex,
  });

  if (raw.length === 0) throw new Error("Листът е празен.");

  const headers = Object.keys(raw[0]);

  const nameCol = findCol(headers, NAME_KEYS);
  const skuCol = findCol(headers, SKU_KEYS);
  const categoryCol = findCol(headers, CATEGORY_KEYS);
  const brandCol = findCol(headers, BRAND_KEYS);
  const priceCol = findCol(headers, PRICE_KEYS);
  const qtyCol = findCol(headers, QTY_KEYS);
  const descCol = findCol(headers, DESC_KEYS);

  // Optional wine columns — folded into `specs`/`country`, never required.
  const regionCol = findCol(headers, REGION_KEYS);
  const countryCol = findCol(headers, COUNTRY_KEYS);
  const grapeCol = findCol(headers, GRAPE_KEYS);
  const vintageCol = findCol(headers, VINTAGE_KEYS);
  const volumeCol = findCol(headers, VOLUME_KEYS);
  const abvCol = findCol(headers, ABV_KEYS);

  // Optional cigar columns (format, wrapper, strength, pack).
  const formatCol = findCol(headers, FORMAT_KEYS);
  const wrapperCol = findCol(headers, WRAPPER_KEYS);
  const strengthCol = findCol(headers, STRENGTH_KEYS);
  const packCol = findCol(headers, PACK_KEYS);

  if (!nameCol) {
    throw new Error(
      `Не намерих колона с наименование. Намерени колони: ${headers.slice(0, 8).join(", ")}`,
    );
  }

  const cell = (r: Record<string, unknown>, col: string | null): string =>
    col ? String(r[col] ?? "").trim() : "";

  const rows: SheetRow[] = [];
  for (const r of raw) {
    const name = cell(r, nameCol);
    if (!name) continue;

    const country = cell(r, countryCol) || null;
    const volume = cell(r, volumeCol) || null;
    // ABV cells often store the number with a display-only "%" (raw read drops
    // it), so re-add "%" for a numeric value that doesn't already carry one.
    const abvRaw = cell(r, abvCol);
    const abv = abvRaw && !abvRaw.includes("%") && Number.isFinite(parseFloat(abvRaw.replace(",", ".")))
      ? `${abvRaw}%`
      : abvRaw;

    // One human-readable fact line for the description AI — only the attributes
    // the sheet actually carries, in reading order. The wine type travels
    // separately as `category`, so it is deliberately not repeated here.
    const specPairs: Array<[string, string]> = [
      ["Регион", cell(r, regionCol)],
      ["Държава", country ?? ""],
      ["Сорт грозде", cell(r, grapeCol)],
      ["Реколта", cell(r, vintageCol)],
      ["Обем", volume ? formatVolume(volume) : ""],
      ["Алкохол", abv],
      // Cigar attributes — empty for drinks rows, so they simply drop out.
      ["Формат", cell(r, formatCol)],
      ["Обвивка", cell(r, wrapperCol)],
      ["Сила", cell(r, strengthCol)],
      ["Опаковка", cell(r, packCol)],
    ];
    // Frina's cigar stock sheet has no category column; its „ВИД“ column holds
    // the vitola or wrapper (Toro, Robusto, Maduro…). That is a format, not a
    // category: the row is a cigar and the value travels as a spec.
    let category = categoryCol ? cell(r, categoryCol) || null : null;
    if (category && CIGAR_VITOLA_RE.test(category)) {
      specPairs.push(["Вид", category]);
      category = "Пури";
    }
    const specs = specPairs.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(" · ") || null;

    rows.push({
      name,
      sku: skuCol ? cell(r, skuCol) || null : null,
      category,
      brand: brandCol ? cell(r, brandCol) || null : null,
      price: priceCol ? parsePrice(r[priceCol]) : null,
      quantity: qtyCol ? parseQty(r[qtyCol]) : null,
      description: descCol ? cell(r, descCol) || null : null,
      country,
      volume,
      specs,
    });
  }

  if (rows.length === 0) throw new Error("Не намерих нито един ред с продукт.");

  // Wine offers list the same wine in several bottle sizes under ONE name
  // (standard, magnum, jeroboam…). Left alone they collapse into indistinguish-
  // able products, so append the formatted volume to every member of a colliding
  // name group. Unique products keep their clean name (kinder to image search).
  const nameCounts = new Map<string, number>();
  for (const r of rows) nameCounts.set(r.name, (nameCounts.get(r.name) ?? 0) + 1);
  for (const r of rows) {
    if ((nameCounts.get(r.name) ?? 0) > 1 && r.volume) {
      const vol = formatVolume(r.volume);
      if (vol) r.name = `${r.name} (${vol})`;
    }
  }

  return {
    rows,
    mapping: {
      name: nameCol,
      sku: skuCol,
      category: categoryCol,
      brand: brandCol,
      price: priceCol,
      description: descCol,
    },
  };
}
