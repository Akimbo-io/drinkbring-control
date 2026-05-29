/**
 * Mock data for the demo build.
 * Replace each export with real data sources as integrations come online.
 */

export type Product = {
  id: string;
  sku: string;
  name: string;
  category: "whisky" | "vodka" | "rum" | "gin" | "wine" | "liqueur" | "champagne" | "other";
  volumeMl: number;
  abv: number;
  price: number;
  cost: number;
  stock: number;
  description?: string;
  imageUrl?: string;
  status: "live" | "draft" | "pending_ai" | "missing_assets";
  origin?: string;
  tags?: string[];
};

export const COMPETITOR_SHOPS = [
  { id: "sid", name: "Sid-shop", domain: "sid-shop.com" },
  { id: "nokov", name: "Ноков и Син", domain: "nokovsin.com" },
  { id: "whiskeybrands", name: "Whiskey Brands", domain: "whiskeybrands.bg" },
  { id: "didico", name: "Didico", domain: "didico.bg" },
  { id: "partydrinks", name: "PartyDrinks", domain: "partydrinks.bg" },
  { id: "avanti", name: "Avanti", domain: "avanti.bg" },
  { id: "whiskystore", name: "WhiskyStore", domain: "whiskystore.bg" },
  { id: "meik98", name: "Меик 98", domain: "meik98.bg" },
  { id: "drinkstrade", name: "DrinksTrade", domain: "drinkstrade.bg" },
  { id: "vinbg", name: "VinBG", domain: "vinbg.com" },
  { id: "alkomag", name: "Alko Maximum", domain: "alkomag.bg" },
  { id: "alkomania", name: "Alkomania", domain: "alkomania.bg" },
] as const;

export type CompetitorId = (typeof COMPETITOR_SHOPS)[number]["id"];

export const mockProducts: Product[] = [
  {
    id: "p_mac18",
    sku: "WHK-MAC18-700",
    name: "Macallan 18 Sherry Oak",
    category: "whisky",
    volumeMl: 700,
    abv: 43,
    price: 459,
    cost: 360,
    stock: 7,
    status: "live",
    origin: "Шотландия",
    description:
      "Едно от знаковите изражения на Macallan: 18 години в шери дъбови бъчви, тъмен карамел, сушени плодове и подправки.",
    imageUrl: "/products/mac18.png",
    tags: ["лимитирани", "сингъл малц"],
  },
  {
    id: "p_hib17",
    sku: "WHK-HIB17-700",
    name: "Hibiki 17 Year Old",
    category: "whisky",
    volumeMl: 700,
    abv: 43,
    price: 619,
    cost: 510,
    stock: 3,
    status: "live",
    origin: "Япония",
    description:
      "Хармоничен бленд от Yamazaki, Hakushu и Chita. Цветни нотки, мед, плодова сладост, копринен завършек.",
    imageUrl: "/products/hib17.png",
    tags: ["japan", "bestseller"],
  },
  {
    id: "p_bel",
    sku: "VOD-BEL-1L",
    name: "Beluga Noble 1L",
    category: "vodka",
    volumeMl: 1000,
    abv: 40,
    price: 78.5,
    cost: 58,
    stock: 22,
    status: "live",
    origin: "Русия",
    imageUrl: "/products/beluga.png",
  },
  {
    id: "p_bar",
    sku: "WIN-BAR-MED",
    name: "Barolo Medoro 2018",
    category: "wine",
    volumeMl: 750,
    abv: 14,
    price: 129,
    cost: 96,
    stock: 14,
    status: "live",
    origin: "Италия",
    imageUrl: "/products/barolo.png",
  },
  {
    id: "p_jgr",
    sku: "JGR-ORG-1L",
    name: "Jägermeister Orange 1L",
    category: "liqueur",
    volumeMl: 1000,
    abv: 33,
    price: 38.9,
    cost: 28,
    stock: 36,
    status: "live",
    origin: "Германия",
    imageUrl: "/products/jager.png",
  },
  {
    id: "p_tal10",
    sku: "WHK-TAL10-700",
    name: "Talisker 10 Year Old",
    category: "whisky",
    volumeMl: 700,
    abv: 45.8,
    price: 96,
    cost: 72,
    stock: 18,
    status: "pending_ai",
    origin: "Шотландия",
  },
  {
    id: "p_dom",
    sku: "WIN-DOM-2015",
    name: "Dom Pérignon Vintage 2015",
    category: "champagne",
    volumeMl: 750,
    abv: 12.5,
    price: 489,
    cost: 380,
    stock: 4,
    status: "pending_ai",
    origin: "Франция",
  },
  {
    id: "p_zac",
    sku: "RUM-ZAC23-700",
    name: "Zacapa Centenario 23",
    category: "rum",
    volumeMl: 700,
    abv: 40,
    price: 119,
    cost: 88,
    stock: 11,
    status: "missing_assets",
    origin: "Гватемала",
  },
  {
    id: "p_hen",
    sku: "GIN-HEN-700",
    name: "Hendrick's Gin",
    category: "gin",
    volumeMl: 700,
    abv: 44,
    price: 64,
    cost: 46,
    stock: 28,
    status: "draft",
    origin: "Шотландия",
  },
  {
    id: "p_bom",
    sku: "GIN-BOM-1L",
    name: "Bombay Sapphire 1L",
    category: "gin",
    volumeMl: 1000,
    abv: 47,
    price: 49,
    cost: 36,
    stock: 41,
    status: "draft",
    origin: "Великобритания",
  },
];

export type CompetitorPriceRow = {
  productId: string;
  prices: Record<CompetitorId | "us", number | null>;
  lowestId: CompetitorId | "us";
  ourRank: number;
  totalShops: number;
};

export const mockCompetitorPrices: CompetitorPriceRow[] = [
  {
    productId: "p_mac18",
    prices: {
      us: 459,
      sid: 462,
      nokov: 469,
      whiskeybrands: 455,
      didico: 451,
      partydrinks: 472,
      avanti: 480,
      whiskystore: 449,
      meik98: null,
      drinkstrade: 459,
      vinbg: null,
      alkomag: 467,
      alkomania: 475,
    },
    lowestId: "whiskystore",
    ourRank: 3,
    totalShops: 10,
  },
  {
    productId: "p_hib17",
    prices: {
      us: 619,
      sid: null,
      nokov: 629,
      whiskeybrands: 622,
      didico: 599,
      partydrinks: 640,
      avanti: 645,
      whiskystore: 615,
      meik98: null,
      drinkstrade: 625,
      vinbg: null,
      alkomag: 630,
      alkomania: null,
    },
    lowestId: "didico",
    ourRank: 3,
    totalShops: 8,
  },
  {
    productId: "p_bel",
    prices: {
      us: 78.5,
      sid: 82,
      nokov: 79.9,
      whiskeybrands: null,
      didico: 79,
      partydrinks: 81,
      avanti: 84,
      whiskystore: null,
      meik98: 80,
      drinkstrade: 79.5,
      vinbg: null,
      alkomag: 78.9,
      alkomania: 82.5,
    },
    lowestId: "us",
    ourRank: 1,
    totalShops: 9,
  },
  {
    productId: "p_bar",
    prices: {
      us: 129,
      sid: 132,
      nokov: 135,
      whiskeybrands: null,
      didico: 130,
      partydrinks: 127,
      avanti: 134,
      whiskystore: null,
      meik98: null,
      drinkstrade: 129,
      vinbg: 125,
      alkomag: 130,
      alkomania: null,
    },
    lowestId: "vinbg",
    ourRank: 3,
    totalShops: 8,
  },
  {
    productId: "p_jgr",
    prices: {
      us: 38.9,
      sid: 39.5,
      nokov: 40,
      whiskeybrands: null,
      didico: 38,
      partydrinks: 39,
      avanti: 41,
      whiskystore: null,
      meik98: 38.5,
      drinkstrade: 37.5,
      vinbg: null,
      alkomag: 38.9,
      alkomania: 40,
    },
    lowestId: "drinkstrade",
    ourRank: 4,
    totalShops: 9,
  },
];

export function productById(id: string) {
  return mockProducts.find((p) => p.id === id);
}

export function shopName(id: string) {
  const s = COMPETITOR_SHOPS.find((s) => s.id === id);
  return s?.name ?? id;
}
