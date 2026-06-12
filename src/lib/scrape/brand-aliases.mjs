/**
 * Cyrillic ↔ Latin brand aliases.
 *
 * Bulgarian shops (drinkstrade, sid, others) often write brand names purely
 * in cyrillic phonetic transliteration: "Джак Даниелс", "Абсолют", "Грей Гус".
 * Our products have the Latin form ("Jack Daniel's", "Absolut", "Grey Goose").
 *
 * Without alias expansion these never match — tokens "джак"/"даниелс" share
 * nothing with "jack"/"daniel". This map lets the matcher emit BOTH forms
 * when it sees one, so the inverted-index lookup finds the right products.
 *
 * Conventions:
 *   - Keys are lowercase cyrillic, values are lowercase Latin canonical.
 *   - Both directions are added at build time, so we only define cyrillic→latin.
 *   - When in doubt about a transliteration, omit — false aliases are worse
 *     than missing aliases (the matcher already finds Latin-only names).
 *
 * Curated from the top ~40 brands by product count in our catalog.
 */
export const BRAND_ALIASES = new Map([
  // Whisky/whiskey — Scotch, Irish, American
  ["джак",        "jack"],
  ["даниелс",     "daniels"],
  ["даниелз",     "daniels"],
  ["джони",       "johnnie"],
  ["джонни",      "johnnie"],
  ["john",        "johnnie"], // "John Walker & Sons" = Johnnie Walker premium line
  ["уокър",       "walker"],
  ["уолкър",      "walker"],
  ["джим",        "jim"],
  ["бийм",        "beam"],
  ["биим",        "beam"],
  ["булет",       "bulleit"],
  ["джеймсън",    "jameson"],
  ["джемисън",    "jameson"],
  ["джемесън",    "jameson"],
  ["бушмилс",     "bushmills"],
  ["бушмилз",     "bushmills"],
  ["тийлинг",     "teeling"],
  ["паули",       "powers"],
  ["реддбрест",   "redbreast"],
  ["редбрест",    "redbreast"],
  ["тюламор",     "tullamore"],
  ["туламор",     "tullamore"],
  ["пади",        "paddy"],
  ["мидълтън",    "midleton"],
  ["мидлтън",     "midleton"],
  // Scotch — single malt
  ["макалан",     "macallan"],
  ["гленфидих",   "glenfiddich"],
  ["гленфидик",   "glenfiddich"],
  ["гленфидиш",   "glenfiddich"],
  ["гленливет",   "glenlivet"],
  ["гленливе",    "glenlivet"],
  ["гленмор",     "glenmorangie"],
  ["гленморанджи","glenmorangie"],
  ["далмор",      "dalmore"],
  ["даймор",      "dalmore"],
  ["далмър",      "dalmore"],
  ["лафройг",     "laphroaig"],
  ["лафроиг",     "laphroaig"],
  ["лафроайг",    "laphroaig"],
  ["лагавулин",   "lagavulin"],
  ["лагавюлин",   "lagavulin"],
  ["ардбег",      "ardbeg"],
  ["боумор",      "bowmore"],
  ["боумър",      "bowmore"],
  ["бенриах",     "benriach"],
  ["бенрях",      "benriach"],
  ["балвени",     "balvenie"],
  ["балвенай",    "balvenie"],
  ["спрингбанк",  "springbank"],
  ["талискър",    "talisker"],
  ["талискер",    "talisker"],
  ["джура",       "jura"],
  ["дзхура",      "jura"],
  ["обан",        "oban"],
  ["абърлур",     "aberlour"],
  ["абърлуър",    "aberlour"],
  ["шиваз",       "chivas"],
  ["чивас",       "chivas"],
  ["балантайнс",  "ballantines"],
  ["балантайнз",  "ballantines"],
  ["джонатан",    "johnnie"], // some shops use "Джонатан Уокър" too
  ["мортлах",     "mortlach"],
  ["лаудърс",     "lauders"],
  ["айла",        "islay"],
  ["мист",        "mist"],
  ["монки",       "monkey"],
  ["мънки",       "monkey"],
  ["шолдър",      "shoulder"],
  // Bourbon
  ["бърбън",      "bourbon"],
  ["вудфорд",     "woodford"],
  ["мейкърс",     "makers"],
  ["марк",        "mark"],
  ["уайлд",       "wild"],
  ["търки",       "turkey"],
  ["букърс",      "bookers"],
  // Vodka
  ["абсолют",     "absolut"],
  ["абсолут",     "absolut"],
  ["грей",        "grey"],
  ["гус",         "goose"],
  ["белуга",      "beluga"],
  ["белведере",   "belvedere"],
  ["белведер",    "belvedere"],
  ["сирок",       "ciroc"],
  ["смирнов",     "smirnoff"],
  ["смирноф",     "smirnoff"],
  ["финландия",   "finlandia"],
  ["финляндия",   "finlandia"],
  ["русский",     "russian"],
  ["стандарт",    "standard"],
  ["столичная", ["stolichnaya", "stoli"]],
  ["немиров",     "nemiroff"],
  ["хортица",     "khortytsa"],
  ["дебова",      "debowa"],
  ["дъбова",      "debowa"],
  ["звбровка",    "zubrowka"],
  ["лапландия",   "laponia"],
  ["флирт",       "flirt"],
  ["виру",        "viru"],
  ["валге",       "valge"],
  // Gin
  ["бомбей",      "bombay"],
  ["сапфир",      "sapphire"],
  ["танкверей",   "tanqueray"],
  ["танкарей",    "tanqueray"],
  ["хендрикс",    "hendricks"],
  ["гордон",      "gordon"],
  ["гордонс",     "gordon"],
  ["шлихте",      "schlichte"],
  ["битър", ["bitter", "bitters"]],
  ["кингсмил",    "kingsmill"],
  ["пинк",        "pink"],
  // Rum
  ["бакарди",     "bacardi"],
  ["хавана",      "havana"],
  ["клуб",        "club"],
  ["дипломатико", "diplomatico"],
  ["флор",        "flor"],
  ["канас",       "cana"],
  ["капитан",     "captain"],
  ["морган",      "morgan"],
  ["плантация",   "plantation"],
  ["савой",       "savoy"],
  // Cognac / Brandy
  ["хеннеси",     "hennessy"],
  ["хенеси",      "hennessy"],
  ["мартел",      "martell"],
  ["реми",        "remy"],
  ["ремс",        "remy"],
  ["мартен",      "martin"],
  ["курвоазие",   "courvoisier"],
  ["камю",        "camus"],
  ["меуков",      "meukow"],
  ["сейнт",       "saint"],
  // Liqueur / Bitter
  ["ягермайстер", "jagermeister"],
  ["йегермайстер","jagermeister"],
  ["байлис",      "baileys"],
  ["бейлис",      "baileys"],
  ["камизол",     "campari"],
  ["кампари",     "campari"],
  ["лимончело",   "limoncello"],
  ["шериданс",    "sheridans"],
  ["амарето",     "amaretto"],
  ["дисароно",    "disaronno"],
  ["котнари",     "cotnari"],
  ["фернет",      "fernet"],
  ["бранка",      "branca"],
  // Tequila
  ["патрон",      "patron"],
  ["хосе",        "jose"],
  ["куерво",      "cuervo"],
  ["олмека",      "olmeca"],
  ["сьерра",      "sierra"],
  ["дон",         "don"],
  ["хулио",       "julio"],
  // Champagne / Sparkling
  ["мое", ["moet", "chandon"]],
  ["верьов",      "veuve"],
  ["клико",       "clicquot"],
  ["дом",         "dom"],
  ["перинион",    "perignon"],
  ["перинён",     "perignon"],
  // Wine
  ["шато",        "chateau"],
  ["манзанос",    "manzanos"],
  ["пиатарс",     "pitars"],
  ["рхонеа",      "rhonea"],
  // Flavor / variant words — only ones that DIFFERENTIATE SKUs. We deliberately
  // do NOT alias "японско"/"ирландско" or "сингъл малц" — those are category
  // descriptors, not brand-distinctive. Same in STOPWORDS.
  ["ръж",         "rye"],
  ["хъни",        "honey"],
  ["мед",         "honey"],
  ["ябълка",      "apple"],
  ["ябълков",     "apple"],
  ["ябълкова",    "apple"],
  ["портокал",    "orange"],
  ["лимон",       "lemon"],
  ["вишна",       "cherry"],
  ["череша",      "cherry"],
  ["манго",       "mango"],
  ["диня",        "watermelon"],
  ["кокос",       "coconut"],
  ["ванилия",     "vanilla"],
  ["праскова",    "peach"],
  ["ананас",      "pineapple"],
]);

/**
 * Reverse lookup map built once for tokenize() to consult cheaply.
 * Returns the canonical Latin form for a cyrillic token, or null.
 */
export function aliasFor(token) {
  const v = BRAND_ALIASES.get(token);
  if (v == null) return null;
  return Array.isArray(v) ? v : [v];
}
