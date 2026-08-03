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
  // "Hendrick's" tokenizes to "hendrick" (apostrophe split) — the alias must
  // target that token form, not the possessive-collapsed "hendricks".
  ["хендрикс",    "hendrick"],
  ["дъмпъл",      "dimple"],
  ["димпъл",      "dimple"],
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
  // DrinksTrade transliteration variants (data-driven, 2026-06-13).
  // DrinksTrade writes brands in its own cyrillic scheme that differs from the
  // sid/partydrinks spellings the map was first built from — "макалън" not
  // "макалан", "аберлор" not "абърлур", "джеймисън" not "джеймсън". Each Latin
  // target was verified present in our catalog (product count in parens) before
  // adding, so these are real recoveries, not guesses. This unblocked ~90% of
  // DrinksTrade's whisky listings that previously couldn't share a brand token.
  ["макалън",     "macallan"],    // (40)
  ["аберлор",     "aberlour"],    // (5)
  ["аберфелди",   "aberfeldy"],   // (3)
  ["гленфарклас", "glenfarclas"], // (7)
  ["бунахабен",   "bunnahabhain"],// (8)
  ["кардю",       "cardhu"],      // (12)
  ["лох",         "loch"],        // (4) Loch Lomond
  ["ломонд",      "lomond"],      // (4)
  ["едрадур",     "edradour"],    // (3)
  ["грант",       "grant"],       // (16) Glen Grant / Grant's
  ["грантс",      "grant"],       // William Grant's → "grant" token in our DB
  ["салют",       "salute"],      // (6) Royal Salute
  ["феймъс",      "famous"],      // (11) Famous Grouse
  ["граус",       "grouse"],      // (11)
  ["ханки",       "hankey"],      // (6) Hankey Bannister
  ["банистър",    "bannister"],   // (6)
  ["джеймисън",   "jameson"],     // (9)
  ["уудфорд",     "woodford"],    // (7)
  ["собиески",    "sobieski"],    // (4)
  ["плантейшън",  "plantation"],  // (2) Plantation rum (alt of "плантация")
  ["барсело",     "barcelo"],     // (4) Ron Barceló
  ["диктадор",    "dictador"],    // (1)
  ["метакса",     "metaxa"],      // (9)
  ["готие",       "gautier"],     // (2) Gautier cognac
  ["арарат",      "ararat"],      // (7) Ararat brandy
  ["хайн",        "hine"],        // (2) Hine cognac
  ["роберто",     "roberto"],     // (11) Roberto Cavalli vodka
  ["кавали",      "cavalli"],     // (11)
  ["катти",       "cutty"],       // (1) Cutty Sark
  ["сарк",        "sark"],        // (1)
  ["парк",        "park"],        // (6) Highland Park
  // Cask / wood / finish vocabulary (data-driven, 2026-06-13).
  // The matcher needs TWO distinctive shared tokens. For premium single malts
  // the brand is one; the cask/finish type is the other — and it's exactly
  // what tells "Macallan Double Cask 12" apart from "Triple Cask 12". Our
  // catalog has these in English ("Double Cask", "Sherry Oak"); DrinksTrade
  // writes them in cyrillic ("Дабъл Каск", "Шери Оук"). All targets verified
  // distinctive (≤50 products) so they genuinely gate the right bottling.
  ["дабъл",       "double"],      // (27) Double Cask / Doublewood
  ["трипъл",      "triple"],      // (7)  Triple Cask
  ["каск",        "cask"],        // (79) Cask
  ["ууд",         "wood"],        // (12) Doublewood / Port Wood
  ["оук",         "oak"],         // (24) Sherry Oak / Virgin Oak
  ["шери",        "sherry"],      // (24)
  ["порт",        "port"],        // (14) Port cask / Port Wood
  ["куотър",      "quarter"],     // (4)  Quarter Cask
  ["върджин",     "virgin"],      // (2)  Virgin Oak
  ["дистилърс",   "distillers"],  // (12) Distiller's Edition
  ["дистилър",    "distillers"],
  ["финиш",       "finish"],      // (15) Cask Finish
  ["смоуки",      "smoky"],       // (2)
  ["пийтед",      "peated"],      // (12)
  ["пийтид",      "peated"],
  ["олоросо",     "oloroso"],     // (5)  Oloroso sherry
  ["аниехо",      "anejo"],       // (12) rum/tequila añejo
  ["анехо",       "anejo"],
  ["гран",        "gran"],        // (9)  Gran Reserva
  ["карта",       "carta"],       // (2)  Carta Blanca/Oro/Negra
  ["бланка",      "blanca"],
  ["всоп",        "vsop"],        // (19) cognac grade (token aid; variantSet also guards)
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
  // Competitor brand recoveries (data-driven, 2026-06-24). Top un-aliased
  // Cyrillic brands among unmatched avanti/nokov rows whose Latin target is
  // present in our catalog (count in parens). Spelling variants of existing
  // entries plus a few real gin/champagne brands. Grapes and wine-styles
  // (prosecco/chardonnay/merlot/…) are deliberately omitted — they are generic
  // descriptors, not brand-distinctive, so aliasing them only adds false wine
  // matches.
  ["гордънс",      "gordon"],       // (15) Gordon's gin — "ъ" spelling (cf. гордонс)
  ["моет",         "moet"],         // (15) Moët — full spelling (cf. "мое")
  ["бифитър",      "beefeater"],    // (13) Beefeater gin
  ["бийфитър",     "beefeater"],
  ["гленморанж",   "glenmorangie"], // (7)  spelling variant of гленмор/гленморанджи
  ["аперол",       "aperol"],       // (6)  Aperol
  ["пълтни",       "pulteney"],     // (2)  Old Pulteney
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
