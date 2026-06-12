# DrinkBring /blog — Architecture

Decision: **Hybrid.** Ship on CloudCart's native blog now (optimized as far as it
allows), migrate to a custom Next.js build later. This doc defines the structure,
how each page is optimized "like GMB" within CloudCart, the content data model
(so the later migration is painless), and the Phase-2 custom path.

---

## 1. Page structure & URLs

All on the root domain (subfolder, never a subdomain — keeps ranking authority):

| Page | URL | CloudCart surface | Purpose |
|------|-----|-------------------|---------|
| Blog index | `/blog` | Blog home | Latest + featured, links into clusters |
| Article | `/blog/<slug>` | Article | The post itself |
| Cluster/category | `/blog/category/<cluster>` | Blog category | Topic hub (pillar landing) |
| Tag | `/blog/tag/<tag>` | Tag archive | Secondary grouping |

CloudCart gives us, per article: **SEO title, SEO description, URL slug, featured
image, category, tags, author** — plus an HTML body. That's enough to hit most of
the GMB checklist; the rest we inject into the HTML body (below).

## 2. How each article is optimized "like GMB" — inside CloudCart

The generator already emits all of this; here's where each piece lands:

1. **On-page SEO fields** → CloudCart SEO title (≤60), SEO description (120–160), slug.
2. **Structure** → snippet-answer box after the lead H2, H2/H3 every 200–300 words,
   FAQ block (the BLOG-STANDARD anatomy).
3. **JSON-LD** → CloudCart allows raw HTML in the article body, so the generator can
   append `<script type="application/ld+json">` with **BlogPosting + BreadcrumbList**
   (and FAQPage when there's an FAQ). This is the one "GMB-grade" SEO lever CloudCart
   doesn't expose natively — we smuggle it in via the body. *(Add-on to the generator;
   flagged in the roadmap below.)*
4. **Internal links** → 2–3 product cards (to `/product/<slug>`) + 1–2 sibling/pillar
   posts. This is the commerce + topical-authority engine.
5. **Images** → AI hero + section images (Imagen) + real product photos in cards;
   descriptive Bulgarian alt text on every image.
6. **E-E-A-T** → real author byline (set a real author in CloudCart, not "DrinkBring"),
   Bulgarian-specific content (поводи, кухня), no invented facts.

**CloudCart limitations to accept for now** (and why Phase 2 exists): no control over
the sitemap's blog entries beyond CloudCart's defaults, no per-template tuning, no ISR.
These are SEO-nice, not SEO-critical; content + internal links + JSON-LD matter more.

## 3. Pillar–cluster map

One pillar (broad, 2,500+ words) per cluster + 5–8 spokes, tight internal linking.
Clusters mirror the catalog so every post links to real product/category pages:

- **A — Уиски** (pillar: „Как да изберем уиски") · spokes: видове, за подарък,
  уиски или коняк/ракия, евтино качествено уиски, дегустация.
- **B — Вино & пенливо** (pillar: „Вино за всеки повод") · розе за лято, просеко vs
  шампанско, вино за храна, вино за подарък.
- **C — Джин, ром, текила & коктейли** (pillar: „Коктейли за вкъщи") · джин-тоник,
  летни коктейли, ром гид, текила/Маргарита.
- **D — Подаръци & поводи** (commercial gold) · подарък за мъж/жена, бутилка за
  Коледа/Нова година, кошници, Трифон Зарезан.
- **E — Шоколад & съчетания** (your differentiator) · шоколад и вино, шоколад за подарък.

Cluster = CloudCart **category**; the generator's `--type` + `--types-filter` map onto
these. Keyword seeds for each come from `keywords.py` (free Bulgarian autocomplete).

## 4. Content data model (forward-compatible with the custom build)

Store every generated post as a folder + a registry row, using **the same field names
as GMB's `blog_posts`** so Phase 2 (or your automations dashboard) can ingest it as-is:

```
posts/<slug>/
  article.html        # CloudCart-ready body
  meta.json           # {slug,title,meta_title,meta_description,category,cluster,
                      #  tags,author,status,cover_image,og_image,published_at,source:"ai"}
  images/*.png        # AI hero + sections
posts/registry.json   # index of all posts (for the manager + sitemap later)
```

`status`: draft → in_review → published (human flips it — never auto-publish).
This mirrors GMB exactly, so migrating to a Supabase-backed custom blog later is a
straight import, not a rewrite.

## 5. Image hosting

Generated images commit to the catalog repo under `/blog-images/` and serve via the
raw GitHub URL (same approach as your 748 product photos — `--image-base-url`).
Works immediately; for production scale, swap the base URL to a CDN/your storage later.

## 6. Phase 2 — the custom Next.js build (when volume justifies it)

Lift the GMB blog frontend almost verbatim (it already exists on `feat/blog-landing`):
ISR `/blog` + `/blog/[slug]` (SSG + generateMetadata), `sitemap.ts`, `robots.ts`,
`rss.xml`, full JSON-LD, reading the **same content model** above. Reverse-proxy it at
`drinkbring.com/blog` so authority stays on the root domain. Wire the generator's
output straight into it. Because the data model already matches, this is config +
deploy, not re-authoring content.

## 7. Roadmap (generator add-ons to reach full parity)

- [x] **JSON-LD injector** (BlogPosting + BreadcrumbList + FAQPage) appended to body — `jsonld.py`.
- [x] **`posts/` registry writer** + GMB-shaped `meta.json` per post — `registry.py` (`--save-to`).
- [ ] Sibling/pillar internal-link suggester (only real published slugs — GMB's guard).
- [ ] CloudCart API publisher (needs the store API token; manual paste until then).
