/** Unit test: strict "already in the shop?" name rules for the catalog upload
 *  (src/lib/catalog-dedup-rules.ts). Pure, no network, no DB.
 *  Cases are real rows from the 840-row Microinvest goods list (Стоки DB) and
 *  real live catalog names they did or did not match on 28 Oct 2026.
 *  npx tsx --test scripts/_catalog-dedup-rules.test.mts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNameIndex,
  compareNames,
  findNameDuplicate,
  findNameDuplicates,
  nameFacts,
  parseVolume,
  skeleton,
} from "../src/lib/catalog-dedup-rules";

const verdict = (sheet: string, shop: string) =>
  compareNames(nameFacts(sheet), nameFacts(shop)).verdict;

test("skeleton bridges Bulgarian transliteration and Latin spelling", () => {
  assert.equal(skeleton("ХЕНЕСИ"), skeleton("Hennessy"));
  assert.equal(skeleton("ПАСПОРТ"), skeleton("Passport"));
  assert.equal(skeleton("ЦИТРОН"), skeleton("Citron"));
  assert.equal(skeleton("ЧИВАС"), skeleton("Chivas"));
  assert.equal(skeleton("ФИНЛАНДИЯ"), skeleton("Finlandia"));
});

test("sizes parse from Microinvest and shop spellings", () => {
  assert.equal(parseVolume("ЧИВАС РЕГАЛ 12Г 0.7/40"), 700);
  assert.equal(parseVolume("ГРАНТС ТРИПЪЛ УУД 1Л/40"), 1000);
  assert.equal(parseVolume("ПЕРНО 1 Л/40"), 1000);
  assert.equal(parseVolume("Водка Absolut Blue 4,5л. 40%"), 4500);
  assert.equal(parseVolume("Уиски Chivas Regal 18 years  200 ml. 40%"), 200);
  assert.equal(parseVolume("ВОДА ФИДЖИ 500МЛ"), 500);
  assert.equal(parseVolume("0.750"), 750);
});

test("same brand + line + age + size → same (not new)", () => {
  assert.equal(verdict("ХЕНЕСИ ХО 0.7/40", "Коняк Hennessy XO  700ml. 40%"), "same");
  assert.equal(verdict("ЧИВАС РЕГАЛ 12Г 0.7/40", "Уиски Chivas Regal 12 years  700ml. 40%"), "same");
  assert.equal(verdict("АБСОЛЮТ ЦИТРОН 0.7/40", "Водка Absolut Citron 700ml 40%"), "same");
  assert.equal(verdict("ФИНЛАНДИЯ 1/40", "Водка Finlandia 1L 40%"), "same");
  assert.equal(verdict("РЕМИ МАРТЕН VSOP 0.7/40", "Коняк Remy Martin VSOP 700ml 40%"), "same");
  assert.equal(verdict("ГРАНТС ТРИПЪЛ УУД 0.7/40 - МЛ", "Уиски Grant's - Triple Wood Blended Scotch 700ml 40%"), "same");
  // „+КУТ." (with box) is packaging, not a different product.
  assert.equal(verdict("ПАТРОН АНЕХО +КУТ. 0.7/40", "Текила Patron Anejo 700ml 40%"), "same");
  // A shop name with no size is the standard bottle.
  assert.equal(verdict("ЛОХ ЛОМОНД 12Г. 0.7/40", "Loch Lomond 12"), "same");
});

test("hard conflicts are never a duplicate", () => {
  // different size
  assert.equal(verdict("ГРАНТС ТРИПЪЛ УУД 1Л/40", "Уиски Grant's - Triple Wood Blended Scotch 700ml 40%"), null);
  assert.equal(verdict("ХЕНЕСИ VS 0.2/40", "Hennessy VS 700 мл"), null);
  // different age, or an age on one side only
  assert.equal(verdict("ЧИВАС РЕГАЛ 18Г. 0.7/40", "Уиски Chivas Regal 12 years  700ml. 40%"), null);
  assert.equal(verdict("БУШМИЛС 12Г 0.7/40", "Уиски Bushmills - Black Bush 700ml. 40%"), null);
  assert.equal(verdict("КАОЛ ИЛА МОХ 0.7/43", "Уиски Caol Ila 12 years 700ml 40%"), null);
  // XO vs VSOP
  assert.equal(verdict("РЕМИ МАРТЕН ХО 0.7/40", "Коняк Remy Martin VSOP 700ml 40%"), null);
  // different drink type from the same maker
  assert.equal(verdict("КОВАЧЕВ ВОДКА 0.7/37.5", "Мента  Kovachev`s  700мл. 25%"), null);
  // gift set vs plain bottle
  assert.equal(verdict("ДЕБОВА СЪС СТОЙКА И 2 ЧАШИ 0.7/40", "Водка Debowa 700мл 40%"), null);
  // a different brand
  assert.equal(verdict("ПЕРИНИ СПУМАНТЕ БРУТ 0.75/11.5", "Спуманте Borgofulvia Spumante Brut 750мл. 11.5%"), null);
  // different flavour words on both sides
  assert.equal(verdict("АБСОЛЮТ ЦИТРОН 1/40", "Absolut Blue 1 л"), null);
});

test("near misses are possible, for a human to decide", () => {
  // the shop name carries an extra word
  assert.equal(verdict("ПАСПОРТ 0.7/40", "Уиски Passport  Selection blended scotch 700ml. 40%"), "possible");
  // size missing on the shop side and not a standard bottle
  assert.equal(verdict("КОЛЛАЛТО САН САЛВАТОРЕ БРУТ 3/11.5", "Collalto San Salvatore Brut"), "possible");
  // different ABV
  assert.equal(verdict("ХАВАНА КЛУБ ЕСПЕШЪЛ 0.7/40", "Ром Havana Club Especial 700ml 37.5%"), "possible");
  // colour on one side only
  assert.equal(verdict("СТОЛИЧНАЯ ПРЕМИУМ РЕД 0.7/40", "Водка Stolichnaya Premium  vodka 700ml. 40%"), "possible");
});

test("index lookup picks the right size and prefers a sure match", () => {
  const index = buildNameIndex([
    { id: 1, name: "Уиски Chivas Regal 12 years 1L. 40%" },
    { id: 2, name: "Уиски Chivas Regal 12 years  700ml. 40%" },
    { id: 3, name: "Chivas Regal 12" },
    { id: 4, name: "Уиски Chivas Regal 18 years  200 ml. 40%" },
    { id: 5, name: "Водка Absolut Blue 700ml. 40%" },
  ]);
  const hit = findNameDuplicate("ЧИВАС РЕГАЛ 12Г 0.7/40", null, index);
  assert.equal(hit?.productId, 2);
  assert.equal(hit?.verdict, "same");
  assert.equal(findNameDuplicate("ЧИВАС РЕГАЛ 12Г 1/40", null, index)?.productId, 1);
  assert.equal(findNameDuplicate("ЧИВАС РЕГАЛ 25Г 0.7/40", null, index), null);
  assert.equal(findNameDuplicate("БЕЛВЕДЕРЕ 0.7/40", null, index), null);
  // alternatives come after the best one
  const all = findNameDuplicates("ЧИВАС РЕГАЛ 12Г 0.7/40", null, index);
  assert.equal(all[0].productId, 2);
  assert.ok(all.every((d) => d.productId !== 1)); // 1L is a hard size conflict
});

test("a product another row already matched by Код is only possible", () => {
  const index = buildNameIndex([{ id: 7, name: "Водка Grey Goose 1L. 40%" }]);
  assert.equal(findNameDuplicate("ГРЕЙ ГУС 1/40 - НОВ", null, index)?.verdict, "same");
  assert.equal(findNameDuplicate("ГРЕЙ ГУС 1/40 - НОВ", null, index, new Set([7]))?.verdict, "possible");
});

test("a sheet volume cell is used when the name has no size", () => {
  const index = buildNameIndex([{ id: 9, name: "Бяло вино Manzanos Siglo Blanco 750ml 12%" }]);
  assert.equal(findNameDuplicate("Manzanos Siglo Blanco", "0.750", index)?.verdict, "same");
  assert.equal(findNameDuplicate("Manzanos Siglo Blanco", "1.500", index), null);
});
