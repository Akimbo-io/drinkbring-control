export const meta = {
  name: 'source-clean-bottles',
  description: 'Find one clean single-bottle packshot (Amazon-first) per flagged product — Haiku agents',
  phases: [{ title: 'Source', detail: 'one cheap Haiku agent per product, quick web search for a clean bottle photo' }],
};

// Products needing a fresh clean source photo. hint = English brand+variant I
// resolved from the Bulgarian name (helps the search); glass = expected glass so
// the agent notes clear vs opaque; vol/cat for disambiguation.
const PRODUCTS = [
  { sku: '23423', hint: 'Glenfiddich 15 Year Old Solera Reserve single malt', vol: '0.7L', glass: 'opaque', note: 'JUST the bottle, no gift glasses' },
  { sku: '23431', hint: "Gordon's Pink Gin", vol: '1L', glass: 'clear-pink' },
  { sku: '24546', hint: "Gordon's Tropical Passionfruit Gin", vol: '0.7L', glass: 'clear' },
  { sku: '24123', hint: 'Grey Goose Vodka', vol: '1L', glass: 'clear' },
  { sku: '23428', hint: 'Dalmore 15 Year Old single malt whisky', vol: '0.7L', glass: 'opaque' },
  { sku: '24041', hint: 'Debowa Debova Oak Polska vodka barrel-shaped round bottle', vol: '0.7L', glass: 'wood-barrel', note: 'round oak-barrel shaped bottle, just the bottle no glasses' },
  { sku: '24557', hint: 'John Barr Finest Blended Scotch Whisky (red label)', vol: '1L', glass: 'opaque', note: 'just the bottle, no gift box or glasses' },
  { sku: '23351', hint: 'Johnnie Walker Blue Label King George V', vol: '0.7L', glass: 'opaque', note: 'the decanter bottle alone, NOT the blue box' },
  { sku: '544', hint: 'Johnnie Walker Gold Label Reserve', vol: '1L', glass: 'opaque' },
  { sku: '24333', hint: 'Johnnie Walker Gold Label Reserve', vol: '0.7L', glass: 'opaque' },
  { sku: '24098', hint: 'Dictador Colombian White Aged Gin Ortodoxy', vol: '0.7L', glass: 'clear', note: 'just the bottle, no box or glass' },
  { sku: '23999', hint: 'Janneau VS Grand Armagnac', vol: '0.7L', glass: 'opaque', note: 'just the bottle, no box' },
  { sku: '651', hint: 'Camus VSOP Elegance Cognac', vol: '0.7L', glass: 'opaque', note: 'just the bottle, no box or award medals' },
  { sku: '23980', hint: 'Kovachev anise drink (Bulgarian, Kovachev Spirits, "Anasonova")', vol: '1L', glass: 'clear' },
  { sku: '23976', hint: 'Kovachev Brandy (Bulgarian, Kovachev Spirits)', vol: '1L', glass: 'opaque' },
  { sku: '23987', hint: 'Koskenkorva Lemon Lime Yarrow vodka', vol: '1L', glass: 'clear', note: 'a real bottle photo, NOT a flat label graphic' },
  { sku: '23468', hint: 'Macallan Rare Cask 2023 single malt', vol: '0.7L', glass: 'opaque', note: 'just the bottle, no presentation box' },
  { sku: '24559', hint: 'Gin Mare Mediterranean Gin (frosted bottle)', vol: '1L', glass: 'frosted' },
  { sku: '22354', hint: 'Mateus Rose (Mateus Blanco) sparkling wine, green bottle', vol: '0.75L', glass: 'green' },
  { sku: '24043', hint: 'Ostoya Vodka (Polish)', vol: '0.7L', glass: 'clear', note: 'just the bottle, NOT the gift box with glasses' },
  { sku: '24042', hint: 'Ostoya Vodka (Polish)', vol: '0.7L', glass: 'clear', note: 'just the bottle, NOT the gift box' },
  { sku: '23797', hint: 'Patron Anejo Tequila', vol: '1L', glass: 'opaque', note: 'just the bottle, no orange box' },
  { sku: '23502', hint: 'Presidente Marti 15 anos rum (Ron Presidente Marti)', vol: '0.7L', glass: 'opaque', note: 'just the bottle, no box' },
  { sku: '23596', hint: 'Sambuca Molinari Extra', vol: '0.7L', glass: 'clear', note: 'single bottle centered, nothing else in frame' },
  { sku: '22766', hint: 'Signal Hill Canadian Whisky', vol: '0.7L', glass: 'opaque', note: 'clean studio photo on white' },
  { sku: '21858', hint: 'The Singleton of Glendullan Classic single malt', vol: '1L', glass: 'opaque', note: 'just the bottle, no box' },
  { sku: '22868', hint: 'Russian Standard Original Vodka', vol: '0.7L', glass: 'clear' },
  { sku: '24289', hint: 'Stara Sokolova Dunja Lux quince rakia (Bulgarian)', vol: '0.7L', glass: 'opaque' },
  { sku: '23513', hint: 'Stara Sokolova Dunja quince rakia (Bulgarian)', vol: '0.7L', glass: 'opaque', note: 'clean white background, no yellow frame' },
  { sku: '23511', hint: 'Stara Sokolova Krusha pear rakia (Bulgarian)', vol: '0.7L', glass: 'opaque', note: 'clean white background, no yellow frame' },
  { sku: '23799', hint: 'Woodford Reserve Batch Proof bourbon', vol: '0.7L', glass: 'opaque', note: 'FULL bottle incl. cap, not cropped' },
];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sku: { type: 'string' },
    product: { type: 'string' },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', description: 'direct image file URL (.jpg/.png/.webp) that loads on its own' },
          kind: { type: 'string', enum: ['amazon', 'retailer-white', 'transparent-cutout', 'clear-frosted-glass', 'uncertain'] },
          full_bottle: { type: 'boolean', description: 'whole bottle incl. cap visible, nothing cropped' },
          confirmed_loads: { type: 'boolean', description: 'you fetched it and it returned a real image' },
          source_page: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['url', 'kind', 'full_bottle', 'confirmed_loads'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['sku', 'product', 'candidates'],
};

function prompt(p) {
  return `Find a clean e-commerce PRODUCT PHOTO of this exact bottle for a studio catalog slide.

PRODUCT: ${p.hint}
Volume: ${p.vol}. Expected glass: ${p.glass}.${p.note ? '\nIMPORTANT: ' + p.note : ''}

The photo MUST be ALL of:
- a SINGLE bare bottle, upright, front label facing forward
- on a PLAIN WHITE or fully transparent background (a studio packshot)
- the WHOLE bottle including the cap/cork — nothing cropped off the top or sides
- the correct variant, edition, age and volume
- high resolution (ideally >=1000px tall)
- a DIRECT image-file URL ending in .jpg/.jpeg/.png/.webp that loads by itself

REJECT: gift boxes, tins, cases, extra glasses/tumblers, multiple bottles, flat label-only images, award medals, lifestyle/bar scenes, watermarked stock (alamy, shutterstock, getty, dreamstime, istock, 123rf, depositphotos), and 3D-model renders.

STRONGLY PREFER an Amazon image (host m.media-amazon.com/images/...). IMPORTANT: alcohol is NOT sold on amazon.com — search the EUROPEAN Amazon sites (amazon.it, amazon.de, amazon.co.uk, amazon.es), which carry spirits and have clean packshots; the image host is the same m.media-amazon.com either way. Otherwise use a retailer CDN (Shopify /cdn/shop/..., BigCommerce, a European spirits distributor).

Work QUICKLY and FRUGALLY: do a MAXIMUM of 2 web searches total (the search budget is shared and limited), grab your best candidate, FETCH it once to confirm it loads (set confirmed_loads), and return. Do NOT browse many sites. If you cannot find one in 2 searches, return an empty candidates array and say why in notes.`;
}

// Second pass: only the SKUs the first run couldn't source (it exhausted the
// shared search budget). Empty set = all products.
const MISSING = new Set(['23423', '24123', '24041', '24557', '23980', '23976', '23987', '23468', '24559', '22354', '24043', '24042', '23797', '23502', '23596', '22766', '21858', '22868', '24289', '23513', '23511', '23799']);
const TARGETS = MISSING.size ? PRODUCTS.filter((p) => MISSING.has(p.sku)) : PRODUCTS;

phase('Source');
const results = await parallel(
  TARGETS.map((p) => () =>
    // Cheap model + low effort: this is web lookup, not reasoning. Force the sku
    // from OUR list (agents kept echoing slugs/ASINs into the sku field).
    agent(prompt(p), { label: `src:${p.sku} ${p.hint.slice(0, 20)}`, phase: 'Source', schema: SCHEMA, model: 'haiku', effort: 'low' })
      .then((r) => (r ? { ...r, sku: p.sku } : { sku: p.sku, product: p.hint, candidates: [] }))
  )
);

const ok = results.filter(Boolean);
for (const r of ok) log(`${r.sku}: ${r.candidates?.length ?? 0} cand — ${r.candidates?.[0]?.url?.slice(0, 70) ?? 'NONE'}`);
log(`done: ${ok.length}/${PRODUCTS.length} with a result`);
return ok;
