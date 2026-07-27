import { createClient } from "@supabase/supabase-js";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const id = process.argv[2] ?? "2dc5e92d-2a68-4f4d-b979-9f9bf833fe6c";
const { data } = await sb.from("catalog_review_batches").select("state").eq("id", id).single();
const rows = (data as any).state.rows as any[];

const desc = rows.filter((r) => r.description?.trim());
const seoLens = desc.map((r) => r.seoDescription?.length ?? 0);
const overSeo = desc.filter((r) => (r.seoDescription?.length ?? 0) > 160);
const noSub = desc.filter((r) => !r.subheading?.trim());
const noSeo = desc.filter((r) => !r.seoDescription?.trim());
const emDash = desc.filter((r) => /—/.test((r.description ?? "") + (r.subheading ?? "") + (r.seoDescription ?? "")));
const banned = desc.filter((r) => /купи сега|ТОП цена|DrinkBring/i.test(r.description ?? ""));
const wordCounts = desc.map((r) => (r.description ?? "").split(/\s+/).length);
const shortDesc = desc.filter((r) => (r.description ?? "").split(/\s+/).length < 90);
const noImg = rows.filter((r) => !(r.imageSlots && Object.values(r.imageSlots).some(Boolean)));

const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

console.log(`total rows            ${rows.length}`);
console.log(`with description      ${desc.length}`);
console.log(`SEO length  min/med/max  ${Math.min(...seoLens)} / ${med(seoLens)} / ${Math.max(...seoLens)}   (over 160: ${overSeo.length})`);
console.log(`description words min/med/max  ${Math.min(...wordCounts)} / ${med(wordCounts)} / ${Math.max(...wordCounts)}   (under 90 words: ${shortDesc.length})`);
console.log(`empty subheading      ${noSub.length}`);
console.log(`empty SEO             ${noSeo.length}`);
console.log(`em-dash present       ${emDash.length}`);
console.log(`banned phrase         ${banned.length}`);
console.log(`\nwithout any photo (${noImg.length}):`);
for (const r of noImg) console.log(`  • ${r.name}`);
if (shortDesc.length) {
  console.log(`\nshortest descriptions:`);
  for (const r of shortDesc.slice(0, 8)) console.log(`  • ${(r.description ?? "").split(/\s+/).length}w  ${r.name}`);
}
