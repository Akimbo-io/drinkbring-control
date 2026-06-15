/**
 * Regenerate both images for blog post 3 (CloudCart post 9) using real
 * DrinkBring whisky product photos as reference images for gpt-image-2.
 *
 * Reference products (from DrinkBring catalog, manually chosen):
 *   - Glenfiddich 15       (classic premium gift)
 *   - Aberlour 12 NCF      (premium single malt)
 *   - Glen Moray + glasses (gift set — perfect for gift article)
 */
import { createClient } from '@supabase/supabase-js';

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const CC_BASE = process.env.CLOUDCART_API_BASE ?? 'https://drinkbring.com/api/v2';
const CC_KEY = process.env.CLOUDCART_API_KEY;

const SUPABASE_POST_ID = 3;
const CC_POST_ID = 9;
const TITLE = 'Топ уискита за подарък: как да изберем за специален повод';

const PRODUCT_IMAGE_URLS = [
  'https://drinkbring.com/cdn/img/products/5111/glenfiddich-15-y-o-image_5ea2d8543eb09.jpeg?width=1920&height=1920',
  'https://drinkbring.com/cdn/img/products/5108/aberlour-12-68dbb33cce213.jpeg?width=1920&height=1920',
  'https://drinkbring.com/cdn/img/products/5109/glen-moray-sherry-cask-with-2-glasses-image_5e7cbd706add7.jpeg?width=1920&height=1920',
];

const HERO_PROMPT =
  `Premium editorial photograph for a drinks magazine article: "${TITLE}". ` +
  `Feature the exact whisky bottles shown in the reference product images — render their labels, shapes, and colours faithfully as the main subjects. ` +
  `Arrange the bottles on a pale grey marble surface with one crystal lowball glass with golden amber liquid and a large ice sphere. ` +
  `Lighting: bright soft-box natural light from the left, even exposure, soft shadows — the image is BRIGHT and airy, not dark or moody. ` +
  `Colour palette: warm gold, honey amber, soft whites, pale grey — rich but bright. ` +
  `Camera: 85mm equivalent, f/2.8, shallow depth of field on the nearest bottle. ` +
  `Style: premium lifestyle photography, airy editorial aesthetic like a Harrods catalogue. ` +
  `Absolutely no text added by AI, no watermarks, no people, no faces.`;

const THUMB_PROMPT =
  `Luxury lifestyle photograph for a premium drinks shop blog thumbnail. ` +
  `Feature the exact whisky bottles shown in the reference product images — render their labels, shapes, and colours faithfully. ` +
  `Scene: one of the reference bottles standing in an open luxury gift box lined with gold tissue paper, a satin ribbon and bow wrapped around the box, a small gift tag on the bottle neck. ` +
  `A crystal lowball glass with amber liquid sits beside the box on a warm walnut table. ` +
  `Scattered around: kraft gift wrap, dried orange slices, cinnamon sticks. ` +
  `Lighting: bright warm overhead soft-box (5000K), even and inviting — BRIGHT and warm, not dark. ` +
  `Colour palette: rich gold, warm honey, deep walnut, ivory — festive and premium. ` +
  `Include a text overlay in the lower-left: "${TITLE}" in large bold elegant serif font in white. ` +
  `Style: premium e-commerce editorial, Harrods food & drink catalogue quality. ` +
  `No other text, no logos added by AI, no watermarks, no people.`;

async function fetchProductImages() {
  console.log('⏳ Fetching reference product images...');
  const files = [];
  for (const url of PRODUCT_IMAGE_URLS) {
    const res = await fetch(url);
    if (!res.ok) { console.warn(`  ⚠️  Skipped ${url} (${res.status})`); continue; }
    const buf = await res.arrayBuffer();
    const ct = res.headers.get('content-type') ?? 'image/jpeg';
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    files.push(new File([buf], `ref.${ext}`, { type: ct.split(';')[0] }));
    console.log(`  ✅ Loaded ${url.split('/').pop().split('?')[0]} (${Math.round(buf.byteLength/1024)}kb)`);
  }
  return files;
}

async function generateWithRefs(prompt, refFiles, label) {
  console.log(`\n🎨 Generating ${label}...`);
  const formData = new FormData();
  for (const file of refFiles) {
    formData.append('image[]', file);
  }
  formData.append('prompt', prompt);
  formData.append('model', 'gpt-image-2');
  formData.append('size', '1536x1024');
  formData.append('quality', 'high');
  formData.append('n', '1');

  const res = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPENAI_KEY}` },
    body: formData,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`OpenAI edits ${res.status}: ${err?.error?.message ?? 'unknown'}`);
  }
  const data = await res.json();
  const item = data?.data?.[0] ?? {};
  const b64 = item.b64_json ?? '';
  const url = item.url ?? '';
  if (!b64 && !url) throw new Error(`No image in response: ${JSON.stringify(data).slice(0, 200)}`);
  console.log(`  ✅ Image generated (${b64 ? Math.round(b64.length * 0.75 / 1024) + 'kb b64' : 'URL: ' + url.slice(0, 80)})`);
  return { b64, url };
}

async function uploadToSupabase(sb, result, storagePath) {
  let buf;
  if (result.b64) {
    buf = Buffer.from(result.b64, 'base64');
  } else {
    // Download from temporary URL
    const dlRes = await fetch(result.url);
    if (!dlRes.ok) throw new Error(`Failed to download image from OpenAI: ${dlRes.status}`);
    buf = Buffer.from(await dlRes.arrayBuffer());
  }
  const { error } = await sb.storage
    .from('media')
    .upload(`${storagePath}.png`, buf, { contentType: 'image/png', upsert: true });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
  const publicUrl = sb.storage.from('media').getPublicUrl(`${storagePath}.png`).data.publicUrl;
  const url = `${publicUrl}?v=${Date.now()}`;
  console.log(`  📦 Uploaded: ${url}`);
  return url;
}

async function main() {
  console.log('🚀 Regenerating images for post 3 using real DrinkBring product references\n');

  if (!OPENAI_KEY) throw new Error('OPENAI_API_KEY not set');
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Supabase env missing');

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
  const refFiles = await fetchProductImages();

  if (refFiles.length === 0) throw new Error('No reference images could be loaded');

  // Generate both images in sequence (avoid rate limits on parallel edits calls)
  const heroB64 = await generateWithRefs(HERO_PROMPT, refFiles, 'hero (editorial selection)');
  const thumbB64 = await generateWithRefs(THUMB_PROMPT, refFiles, 'thumbnail (gift scene + title text)');

  console.log('\n📤 Uploading to Supabase Storage...');
  const heroUrl = await uploadToSupabase(sb, heroB64, `blog/${SUPABASE_POST_ID}/hero`);
  const thumbUrl = await uploadToSupabase(sb, thumbB64, `blog/${SUPABASE_POST_ID}/thumbnail`);

  // Update Supabase blog_posts.cover_image_url
  console.log('\n💾 Updating Supabase blog_posts...');
  const { error: dbErr } = await sb
    .from('blog_posts')
    .update({ cover_image_url: thumbUrl })
    .eq('id', SUPABASE_POST_ID);
  if (dbErr) throw new Error(`DB update failed: ${dbErr.message}`);
  console.log('  ✅ cover_image_url updated');

  // Update CloudCart thumbnail via PATCH image_url
  console.log('\n☁️  Patching CloudCart post thumbnail...');
  const ccRes = await fetch(`${CC_BASE}/posts/${CC_POST_ID}`, {
    method: 'PATCH',
    headers: {
      'X-CloudCart-ApiKey': CC_KEY,
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify({
      data: {
        type: 'posts',
        id: String(CC_POST_ID),
        attributes: { image_url: thumbUrl },
      },
    }),
  });
  console.log(`  CloudCart PATCH status: ${ccRes.status}`);
  if (!ccRes.ok) {
    const body = await ccRes.text();
    console.warn('  ⚠️  Thumbnail PATCH response:', body.slice(0, 300));
  } else {
    console.log('  ✅ CloudCart thumbnail updated');
  }

  // Update body HTML to inject new hero image
  // Fetch current body_html, replace the old hero image URL
  console.log('\n📝 Updating hero image in body HTML...');
  const { data: post } = await sb.from('blog_posts').select('body_html').eq('id', SUPABASE_POST_ID).single();
  const oldHtml = post?.body_html ?? '';
  // Replace any existing Storage hero image or placeholder <img>
  const newHtml = oldHtml.replace(
    /https:\/\/[^"']+\/media\/blog\/3\/hero[^"']*/g,
    heroUrl,
  );
  if (newHtml !== oldHtml) {
    await sb.from('blog_posts').update({ body_html: newHtml }).eq('id', SUPABASE_POST_ID);
    console.log('  ✅ Hero image URL updated in body_html');

    // Push updated HTML to CloudCart
    const ccHtml = await fetch(`${CC_BASE}/posts/${CC_POST_ID}`, {
      method: 'PATCH',
      headers: {
        'X-CloudCart-ApiKey': CC_KEY,
        'Content-Type': 'application/vnd.api+json',
      },
      body: JSON.stringify({
        data: {
          type: 'posts',
          id: String(CC_POST_ID),
          attributes: { content: newHtml },
        },
      }),
    });
    console.log(`  CloudCart content PATCH status: ${ccHtml.status}`);
  } else {
    console.log('  ℹ️  No hero URL found in body_html to replace — update manually if needed');
  }

  console.log('\n✅ Done!');
  console.log(`   Hero URL:      ${heroUrl}`);
  console.log(`   Thumbnail URL: ${thumbUrl}`);
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
