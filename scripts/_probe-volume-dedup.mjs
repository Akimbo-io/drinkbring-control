/** Isolate: is the miss caused by the NUMBER format or the transliterated words? */
import { buildIndex, findMatches } from "../src/lib/scrape/matcher.mjs";
const SHOP = [
  { id: 4, name: "Водка Beluga Noble 0.7L 40%", price: 34.5, url: "" },
  { id: 5, name: "Водка Beluga Noble 4.5L 40%", price: 240, url: "" },
  { id: 6, name: "Уиски Ardbeg An Oa 0.7L 46.6%", price: 62, url: "" },
  { id: 1, name: "Водка Absolut Blue 0.7L 40%", price: 17, url: "" },
  { id: 7, name: "Джин Gordon's London Dry 0.7L 37.5%", price: 16.8, url: "" },
];
const index = buildIndex(SHOP);
const t = (name) => {
  const m = findMatches(name, null, SHOP, index, { threshold: 0.3, limit: 1 })[0];
  return m ? `${SHOP.find((p) => p.id === m.productId).name} (${m.confidence.toFixed(2)})` : "NO MATCH";
};
console.log("brand only, cyrillic   БЕЛУГА 4.5/40          ->", t("БЕЛУГА 4.5/40"));
console.log("brand only, comma      БЕЛУГА 4,5/40          ->", t("БЕЛУГА 4,5/40"));
console.log("brand + translit model БЕЛУГА НОУБЪЛ 4.5/40   ->", t("БЕЛУГА НОУБЪЛ 4.5/40"));
console.log("brand + LATIN model    БЕЛУГА NOBLE 4.5/40    ->", t("БЕЛУГА NOBLE 4.5/40"));
console.log("all latin              BELUGA NOBLE 4.5/40    ->", t("BELUGA NOBLE 4.5/40"));
console.log("ardbeg, translit model АРДБЕГ АН ОУ 0.7/46.6  ->", t("АРДБЕГ АН ОУ 0.7/46.6"));
console.log("ardbeg, brand only     АРДБЕГ 0.7/46.6        ->", t("АРДБЕГ 0.7/46.6"));
