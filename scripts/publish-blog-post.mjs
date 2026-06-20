#!/usr/bin/env node
/**
 * One-shot blog publisher — pushes a single draft to drinkbring.com/blog
 * (CloudCart) without going through the dashboard UI or the BLOG_PUBLISH_ENABLED
 * env gate. Mirrors src/app/api/blog/[id]/publish/route.ts but runnable from CLI.
 *
 *   node --env-file=.env.local scripts/publish-blog-post.mjs           # dry run
 *   node --env-file=.env.local scripts/publish-blog-post.mjs --confirm # live POST
 *
 * Options:
 *   --confirm        actually POST to CloudCart and mark the row published
 *   --id <n>         publish a specific blog_posts.id (default: most recent draft)
 *   --active no      land inactive in CloudCart admin (default: yes — go live)
 *
 * Lands ACTIVE by default (drinkbring.com/blog/<slug> shows immediately).
 * Pass `--active no` to land hidden so you can review in CloudCart admin first.
 */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const CC_BASE = (process.env.CLOUDCART_API_BASE ?? "https://drinkbring.com/api/v2").replace(/\/+$/, "");
const CC_KEY = process.env.CLOUDCART_API_KEY;
const BLOG_ID = Number(process.env.CLOUDCART_BLOG_ID ?? "1");
const AUTHOR_ID = Number(process.env.CLOUDCART_BLOG_AUTHOR_ID ?? "4");

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : def;
}
const CONFIRM = process.argv.includes("--confirm");
const POST_ID = arg("--id") ? Number(arg("--id")) : null;
const ACTIVE = (arg("--active", "yes") === "no" ? "no" : "yes");

function die(msg, code = 1) {
  console.error(`✗ ${msg}`);
  process.exit(code);
}

if (!SUPABASE_URL || !SUPABASE_KEY) die("missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
if (!CC_KEY) die("missing CLOUDCART_API_KEY");

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const select = "id, slug, title, meta_title, meta_description, body_html, status, warnings, cloudcart_post_id, cover_image_url, post_type";
let query = sb.from("blog_posts").select(select);
if (POST_ID) {
  query = query.eq("id", POST_ID).maybeSingle();
} else {
  query = query
    .eq("status", "draft")
    .is("cloudcart_post_id", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
}
const { data: post, error } = await query;
if (error) die(`Supabase: ${error.message}`);
if (!post) die(POST_ID ? `post id ${POST_ID} not found` : "no unpublished drafts");

if (post.cloudcart_post_id) die(`post ${post.id} already in CloudCart (cc post ${post.cloudcart_post_id})`);
if (!post.body_html?.trim()) die(`post ${post.id} has no body_html`);
if (post.body_html.includes("[ДАННИ:")) die(`post ${post.id} still has an unfilled [ДАННИ: …] placeholder`);

const plan = {
  post_id: post.id,
  title: post.title,
  slug: post.slug,
  post_type: post.post_type,
  cover_image_url: post.cover_image_url,
  blog_id: BLOG_ID,
  author_id: AUTHOR_ID,
  active: ACTIVE,
  content_bytes: post.body_html.length,
  open_warnings: post.warnings?.length ?? 0,
};
console.log("Plan:");
console.log(JSON.stringify(plan, null, 2));

if (!CONFIRM) {
  console.log("\n(dry run — pass --confirm to POST to CloudCart and go live)");
  process.exit(0);
}

const payload = {
  data: {
    type: "posts",
    attributes: {
      name: post.title,
      seo_title: post.meta_title ?? post.title,
      seo_description: post.meta_description ?? "",
      url_handle: post.slug,
      content: post.body_html,
      active: ACTIVE,
    },
    relationships: {
      blog: { data: { type: "blogs", id: String(BLOG_ID) } },
      author: { data: { type: "authors", id: String(AUTHOR_ID) } },
    },
  },
};
const headers = {
  "X-CloudCart-ApiKey": CC_KEY,
  Accept: "application/vnd.api+json",
  "Content-Type": "application/vnd.api+json",
};

console.log(`\nPOST ${CC_BASE}/posts …`);
const res = await fetch(`${CC_BASE}/posts`, { method: "POST", headers, body: JSON.stringify(payload) });
const body = await res.json().catch(() => ({}));
if (res.status >= 300 || !body?.data?.id) {
  console.error(`CloudCart ${res.status}:`, JSON.stringify(body, null, 2));
  die("CloudCart POST failed — row NOT marked published", 2);
}
const ccPostId = Number(body.data.id);
console.log(`✓ CloudCart post ${ccPostId} created (active=${ACTIVE})`);

if (post.cover_image_url) {
  console.log(`PATCH cover image …`);
  const patchRes = await fetch(`${CC_BASE}/posts/${ccPostId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      data: { type: "posts", id: String(ccPostId), attributes: { image_url: post.cover_image_url } },
    }),
  });
  if (patchRes.status >= 300) {
    console.warn(`! cover PATCH returned ${patchRes.status} — set it manually in CloudCart admin`);
  } else {
    console.log("✓ cover image set");
  }
}

const { error: updErr } = await sb
  .from("blog_posts")
  .update({
    status: "published",
    cloudcart_post_id: ccPostId,
    published_at: new Date().toISOString(),
  })
  .eq("id", post.id);
if (updErr) {
  console.error(`! row update failed: ${updErr.message}`);
  console.error(`!! The article IS in CloudCart (post ${ccPostId}) — do NOT publish again.`);
  process.exit(3);
}

console.log(`\n✓ done. https://drinkbring.com/article/${post.slug}`);
