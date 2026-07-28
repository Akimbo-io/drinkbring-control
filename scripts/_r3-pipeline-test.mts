import fs from "node:fs";
for (const line of fs.readFileSync(".env","utf8").split(/\r?\n/)){const i=line.indexOf("=");if(i<0||line.startsWith("#"))continue;const k=line.slice(0,i).trim();if(!process.env[k])process.env[k]=line.slice(i+1).trim();}
const { generateAiDescription } = await import("../src/lib/ai-enrichment");
const copy = await generateAiDescription({
  name: "Бакарди Карта Бланка 0.7/37.5",
  category: "АЛКОХОЛ/4.РОМ",
  brand_name: "Bacardi",
  original_description: "Bacardi Carta Blanca is a light white rum from Puerto Rico, aged and charcoal-filtered. Notes of vanilla, almond and citrus. Great in a Mojito or Daiquiri.",
  sku: "TEST999",
});
console.log("SUBHEADING:", copy.subheading);
console.log("SEO:", copy.seoDescription);
console.log("\nDESCRIPTION:\n" + copy.description);
