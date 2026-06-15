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
  /** Original description from sheet (if any). */
  description: string | null;
};

// Header keyword lists — partial match, case-insensitive
const NAME_KEYS = ["наименование", "продукт", "стока", "артикул", "name", "product", "title"];
const SKU_KEYS = ["sku", "баркод", "barcode", "код", "арт", "ref"];
const CATEGORY_KEYS = ["категория", "category", "кат", "група", "group"];
const BRAND_KEYS = ["марка", "производител", "бранд", "vendor", "brand"];
const PRICE_KEYS = ["цена", "price", "цена без", "цена с"];
const DESC_KEYS = ["описание", "description", "текст", "text"];

const ALL_KEYS = [...NAME_KEYS, ...SKU_KEYS, ...CATEGORY_KEYS, ...BRAND_KEYS, ...PRICE_KEYS, ...DESC_KEYS];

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
  const descCol = findCol(headers, DESC_KEYS);

  if (!nameCol) {
    throw new Error(
      `Не намерих колона с наименование. Намерени колони: ${headers.slice(0, 8).join(", ")}`,
    );
  }

  const rows: SheetRow[] = [];
  for (const r of raw) {
    const name = String(r[nameCol] ?? "").trim();
    if (!name) continue;
    rows.push({
      name,
      sku: skuCol ? String(r[skuCol] ?? "").trim() || null : null,
      category: categoryCol ? String(r[categoryCol] ?? "").trim() || null : null,
      brand: brandCol ? String(r[brandCol] ?? "").trim() || null : null,
      price: priceCol ? parsePrice(r[priceCol]) : null,
      description: descCol ? String(r[descCol] ?? "").trim() || null : null,
    });
  }

  if (rows.length === 0) throw new Error("Не намерих нито един ред с продукт.");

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
