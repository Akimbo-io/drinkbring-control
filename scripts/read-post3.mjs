import { createClient } from '@supabase/supabase-js';

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const { data, error } = await sb.from('blog_posts').select('id, title, cluster, body_html').eq('id', 3).single();
if (error) { console.error(error); process.exit(1); }

const text = data.body_html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 3000);
console.log('TITLE:', data.title);
console.log('CLUSTER:', data.cluster);
console.log('---TEXT---');
console.log(text);

// Also check products table for whisky products with images
const { data: prods } = await sb
  .from('products')
  .select('name, image, brand_name')
  .not('image', 'is', null)
  .ilike('category', '%уиск%')
  .limit(20);

console.log('\n---WHISKY PRODUCTS WITH IMAGES---');
for (const p of prods ?? []) {
  console.log(`${p.brand_name ?? ''} | ${p.name} | ${p.image}`);
}
