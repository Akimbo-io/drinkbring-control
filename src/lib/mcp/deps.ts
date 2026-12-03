/**
 * The real implementations behind the Claude connector's tools (src/lib/mcp/tools.ts).
 *
 * Rule: reuse, never re-implement. Reads call the same lib loaders the screens
 * use; actions call the same API route handlers the screens call (in-process,
 * via callRoute), so validation, the credits gate, metering and the activity
 * log are literally the dashboard's. Everything runs inside runAsActor(), so
 * those routes see the member behind the personal link.
 *
 * Nothing here can change a price, write a product to CloudCart, publish, flip
 * live mode or delete. The one route that CAN write to CloudCart
 * (approve-product) is only ever called with the literal action "describe",
 * which touches no store.
 */
import { getRequestActor, type RequestActor } from "@/lib/request-actor";
import { callRoute, routeError } from "@/lib/mcp/route-call";
import { getMcpJob, parkJob, startMcpJob, type JobOutcome, type McpJobRow } from "@/lib/mcp/jobs";
import { finishJob } from "@/lib/jobs";
import type { McpDeps, ToolOutput, ReviewGroupFilter, MarkAction } from "@/lib/mcp/tools";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { CHANGE_REQUESTS_MISSING, isMissingTableError } from "@/lib/mcp/errors";

import { getCompetitorPriceData, getPriceDismissals, dismissalKey } from "@/lib/competitors";
import { suggestPrice } from "@/lib/price-rules";
import { getProducts } from "@/lib/products";
import { aliasFor } from "@/lib/scrape/brand-aliases.mjs";
import { isRecentProduct, lastChangedLabel } from "@/lib/product-window";
import { getProductWindowMonths } from "@/lib/product-window-settings";
import { listReviewBatches, getReviewBatch, updateReviewBatchState } from "@/lib/review-batches";
import { rowGroup, rowDrift, type ReviewRow, type RowGroup } from "@/lib/sheet-review-store";
import { getStoredZaRedakcia } from "@/lib/za-redakcia-store";
import { isStale, splitByWindow, summarize } from "@/lib/za-redakcia";
import { getBlogPosts, getBlogPost } from "@/lib/blog";
import { getContentPlan, monthLabelBg, parseMonth } from "@/lib/social-plan";
import { buildCalendar, weekOfDate, sofiaDate } from "@/lib/social-calendar";
import { getLatestDigest } from "@/lib/digest";
import { sofiaToday } from "@/lib/news-digest";
import { getCreditBalance } from "@/lib/credits";
import { formatEur } from "@/lib/credits/pricing";
import { competitorPhotoCandidates, supabaseCompetitorPhotoDb } from "@/lib/competitor-photos";
import { logActivity } from "@/lib/activity-log";
import { SCENE_POLL_CEILING_MS, SCENE_CEILING_MESSAGE } from "@/lib/scene-poll";

import { GET as offersSearchRoute } from "@/app/api/competitors/offers/search/route";
import { POST as generateImagesRoute } from "@/app/api/catalog/generate-images/route";
import { POST as approveProductRoute } from "@/app/api/catalog/approve-product/route";
import { POST as blogGenerateRoute } from "@/app/api/blog/generate/route";
import { POST as blogReviseRoute } from "@/app/api/blog/[id]/revise/route";
import { PATCH as blogPatchRoute } from "@/app/api/blog/[id]/route";
import { POST as socialPlanDraftRoute } from "@/app/api/social/plan/draft/route";
import { POST as requestsRoute } from "@/app/api/requests/route";

/* ------------------------------------------------------------------ helpers */

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://drinkbring-dashboard.vercel.app").replace(/\/$/, "");
}

function actorOrThrow(): RequestActor {
  const a = getRequestActor();
  if (!a) throw new Error("няма потребител за връзката");
  return a;
}

const eur = (n: number | null | undefined) => (n == null ? "няма" : `${n.toFixed(2)} €`);

function bgDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "няма данни";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("bg-BG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Europe/Sofia",
  });
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|h[1-6]|li|tr|div|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export const GROUP_LABEL: Record<RowGroup, string> = {
  changed: "За редакция (вече в магазина, с промяна)",
  ready: "Готови за одобрение",
  new: "Нови",
  possible: "Възможен дубликат",
  duplicate: "Дубликати",
  existing: "Вече в магазина, без промяна",
  created: "Създадени",
};

const STATUS_BG: Record<string, string> = {
  draft: "чернова",
  in_review: "за преглед",
  published: "публикувана",
};

/** Read-modify-write rows of a saved batch, the same whole-state save the
 *  review screen does (PATCH /api/catalog/review-batches/[id]). */
async function patchBatchRows(
  batchIdArg: string,
  ids: string[],
  patch: (row: ReviewRow) => Partial<ReviewRow>,
): Promise<{ ok: boolean; changed: number; missing: string[] }> {
  const batch = await getReviewBatch(batchIdArg);
  if (!batch) return { ok: false, changed: 0, missing: ids };
  const want = new Set(ids);
  const found = new Set<string>();
  const rows = batch.state.rows.map((r) => {
    if (!want.has(r.id)) return r;
    found.add(r.id);
    return { ...r, ...patch(r) };
  });
  if (found.size === 0) return { ok: false, changed: 0, missing: ids };
  const ok = await updateReviewBatchState(batchIdArg, { ...batch.state, rows });
  return { ok, changed: found.size, missing: ids.filter((i) => !found.has(i)) };
}

async function loadRow(batchIdArg: string, rowIdArg: string): Promise<{ row: ReviewRow; title: string } | null> {
  const batch = await getReviewBatch(batchIdArg);
  const row = batch?.state.rows.find((r) => r.id === rowIdArg);
  return batch && row ? { row, title: batch.title } : null;
}

const BATCH_RELOAD_NOTE =
  "Ако партидата е отворена в браузъра, презареди страницата, за да видиш промяната и да не я презапишеш.";

/* ------------------------------------------------------------------ reads */

type OfferResult = {
  name: string;
  shopName: string;
  priceEur: number | null;
  volumeMl: number | null;
  inStock: boolean;
  url: string | null;
  scrapedAt: string | null;
  match: "exact" | "words" | "similar";
};

async function competitorPrices({ query }: { query: string }): Promise<ToolOutput> {
  const dismissals = await getPriceDismissals();
  const dismissedPairs = new Set(dismissals.map((d) => dismissalKey(d.productId, d.shopId)));
  const [data, raw] = await Promise.all([
    getCompetitorPriceData({ q: query, limit: 5, dismissedPairs }),
    callRoute<{ offers?: OfferResult[] }>(offersSearchRoute as never, {
      method: "GET",
      path: `/api/competitors/offers/search?q=${encodeURIComponent(query)}`,
    }),
  ]);

  const products = data.rows.map((r) => {
    // Same eligibility as the /competitors page (src/app/(dashboard)/competitors/page.tsx).
    const s =
      r.cloudcartId != null && r.ourPrice != null && r.credibleLowestPrice != null && !r.ourDiscountActive
        ? suggestPrice({
            ourPrice: r.ourPrice,
            lowestPrice: r.credibleLowestPrice,
            matchConfidence: r.credibleLowestConfidence,
          })
        : null;
    return {
      name: r.productName,
      sku: r.productSku,
      ourPrice: r.ourPrice,
      ourRegularPrice: r.ourRegularPrice,
      discountActive: r.ourDiscountActive,
      url: r.productUrl,
      ourRank: r.ourRank,
      totalShops: r.totalShops,
      offers: r.offers.map((o) => ({
        shop: o.shopName,
        price: o.price,
        date: o.scrapeDate,
        inStock: o.inStock,
        reference: o.reference,
        url: o.url,
      })),
      suggestion: s ? { suggestedEur: s.suggestedEur, deltaEur: s.deltaEur, reason: s.reason, capped: s.capped } : null,
    };
  });

  const precise = (raw.data?.offers ?? []).filter((o) => o.match !== "similar").slice(0, 15);

  const lines: string[] = [];
  if (products.length === 0) lines.push(`В нашия каталог няма проследен продукт за „${query}“.`);
  for (const p of products) {
    lines.push(
      `${p.name}${p.sku ? ` (Код ${p.sku})` : ""}: нашата цена ${eur(p.ourPrice)}${p.discountActive ? ` (с намаление, редовна ${eur(p.ourRegularPrice)})` : ""}, място ${p.ourRank} от ${p.totalShops + 1}`,
    );
    for (const o of p.offers) {
      lines.push(
        `  - ${o.shop}${o.reference ? " (референтна)" : ""}: ${eur(o.price)}, ${bgDate(o.date)}${o.inStock ? "" : ", изчерпан"}`,
      );
    }
    lines.push(
      p.suggestion
        ? `  Предложение по правилата: ${eur(p.suggestion.suggestedEur)} (${p.suggestion.reason}). Само предложение: цената се сменя ръчно в ${appUrl()}/competitors.`
        : "  Няма предложение за промяна на цената.",
    );
  }
  if (precise.length) {
    lines.push("", `Всички оферти при конкурентите за „${query}“ (точни съвпадения):`);
    for (const o of precise) {
      lines.push(`  - ${o.shopName}: ${o.name}, ${eur(o.priceEur)}, ${bgDate(o.scrapedAt)}${o.inStock ? "" : ", изчерпан"}`);
    }
  }
  return {
    text: lines.join("\n"),
    data: { query, products, offers: precise, lastCheck: data.anchorDate },
  };
}

type ProductRow = {
  name: string;
  sku: string | null;
  cloudcart_id?: number | null;
  price: number | null;
  discount_price?: number | null;
  availability: string | null;
  stock_qty?: number | null;
  url: string;
  category: string | null;
  cloudcart_raw?: { date_modified?: string | null; date_added?: string | null } | null;
};

async function findProduct({ query, limit }: { query: string; limit: number }): Promise<ToolOutput> {
  // Same alias bridge as /api/products/search ("макалан" -> "macallan").
  const low = query.toLowerCase();
  const expanded = low
    .split(/\s+/)
    .map((tok) => (aliasFor(tok)?.[0] as string | undefined) ?? tok)
    .join(" ");
  const variants = expanded !== low ? [query, expanded] : [query];
  const months = await getProductWindowMonths();
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const v of variants) {
    const { rows } = await getProducts({ search: v, limit });
    for (const p of rows as unknown as ProductRow[]) {
      const key = `${p.cloudcart_id ?? ""}|${p.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rec = {
        date_modified: p.cloudcart_raw?.date_modified ?? null,
        date_added: p.cloudcart_raw?.date_added ?? null,
        stock_qty: p.stock_qty ?? null,
      };
      out.push({
        name: p.name,
        sku: p.sku,
        cloudcartId: p.cloudcart_id ?? null,
        price: p.price,
        discountPrice: p.discount_price ?? null,
        stock: p.stock_qty ?? null,
        active: p.availability !== "OutOfStock",
        availability: p.availability,
        category: p.category,
        lastChanged: lastChangedLabel(rec),
        recent: isRecentProduct(rec, { months }),
        url: p.url && /^https?:/.test(p.url) ? p.url : null,
      });
      if (out.length >= limit) break;
    }
    if (out.length >= limit) break;
  }
  if (out.length === 0) return { text: `Няма продукт за „${query}“ в копието на магазина.`, data: { products: [] } };
  const lines = out.map(
    (p) =>
      `${p.name}${p.sku ? ` (Код ${p.sku})` : ""}: ${eur(p.price as number | null)}${p.discountPrice ? `, с намаление ${eur(p.discountPrice as number)}` : ""}, наличност ${p.stock ?? "няма данни"}, ${p.active ? "активен" : "изключен"}, последна промяна ${p.lastChanged ?? "няма данни"}${p.recent ? "" : ` (стар: ботовете го пропускат, прозорец ${months} мес.)`}${p.url ? `, ${p.url}` : ""}`,
  );
  return { text: lines.join("\n"), data: { products: out, windowMonths: months } };
}

function groupCounts(rows: ReviewRow[]) {
  const counts: Record<string, number> = {};
  let hidden = 0;
  for (const r of rows) {
    if (r.hidden) {
      hidden++;
      continue;
    }
    const g = rowGroup(r);
    counts[g] = (counts[g] ?? 0) + 1;
  }
  return { counts, hidden };
}

async function approvalOverview(): Promise<ToolOutput> {
  const batches = (await listReviewBatches()).filter((b) => b.remaining > 0).slice(0, 10);
  if (batches.length === 0) {
    return { text: "В „За одобрение“ няма чакащи партиди.", data: { batches: [] } };
  }
  const out = [];
  for (const b of batches) {
    const full = await getReviewBatch(b.id);
    const { counts, hidden } = groupCounts(full?.state.rows ?? []);
    out.push({
      id: b.id,
      title: b.title,
      fileName: b.fileName,
      total: b.total,
      remaining: b.remaining,
      createdBy: b.createdByName,
      createdAt: b.createdAt,
      groups: counts,
      hidden,
    });
  }
  const lines = out.map((b) => {
    const g = (Object.keys(GROUP_LABEL) as RowGroup[])
      .filter((k) => b.groups[k])
      .map((k) => `${GROUP_LABEL[k]}: ${b.groups[k]}`)
      .join("; ");
    return `„${b.title}“ (id ${b.id}), ${bgDate(b.createdAt)}${b.createdBy ? `, качил ${b.createdBy}` : ""}: остават ${b.remaining} от ${b.total}. ${g}${b.hidden ? `; Скрити: ${b.hidden}` : ""}`;
  });
  lines.push(`Отваря се от ${appUrl()}/catalog/queue`);
  return { text: lines.join("\n"), data: { batches: out } };
}

async function reviewRows(a: {
  batch_id: string;
  group: ReviewGroupFilter;
  search?: string;
  limit: number;
  offset: number;
}): Promise<ToolOutput> {
  const batch = await getReviewBatch(a.batch_id);
  if (!batch) return { text: "Няма такава партида.", isError: true };
  const needle = a.search?.toLowerCase();
  const filtered = batch.state.rows.filter((r) => {
    if (a.group === "hidden") {
      if (!r.hidden) return false;
    } else {
      if (r.hidden) return false;
      if (a.group !== "all" && rowGroup(r) !== a.group) return false;
    }
    if (needle && !`${r.name} ${r.sku ?? ""}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const page = filtered.slice(a.offset, a.offset + a.limit).map((r) => {
    const drift = rowDrift(r);
    return {
      id: r.id,
      name: r.name,
      sku: r.sku,
      price: r.price,
      quantity: r.quantity ?? null,
      group: rowGroup(r),
      status: r.status,
      hidden: !!r.hidden,
      duplicateOf: r.duplicate ? { name: r.duplicate.name, productId: r.duplicate.productId, url: r.duplicate.url } : null,
      dedupMark: r.dedupMark ?? null,
      live: r.live ?? null,
      drift,
      hasDescription: !!r.description?.trim(),
      images: Object.keys(r.imageSlots ?? {}),
      imageStatus: r.imageStatus ?? "idle",
    };
  });
  const lines = page.map(
    (r) =>
      `${r.id}: ${r.name}${r.sku ? ` (Код ${r.sku})` : ""}, ${eur(r.price)}${r.quantity != null ? `, бр. ${r.quantity}` : ""}, ${GROUP_LABEL[r.group]}${r.duplicateOf ? `, прилича на „${r.duplicateOf.name}“` : ""}${r.drift?.price ? `, цена в магазина ${eur(r.drift.price.to)}` : ""}${r.drift?.oos ? ", изчерпан онлайн" : ""}${r.hasDescription ? ", има описание" : ""}${r.images.length ? `, снимки: ${r.images.join("/")}` : ""}`,
  );
  return {
    text: `„${batch.title}“: ${filtered.length} реда${a.group === "all" ? "" : ` в групата`}. Показани ${page.length} от ред ${a.offset + 1}.\n${lines.join("\n")}`,
    data: { batchId: batch.id, total: filtered.length, offset: a.offset, rows: page },
  };
}

async function zaRedakcia({ limit, include_old }: { limit: number; include_old: boolean }): Promise<ToolOutput> {
  const stored = await getStoredZaRedakcia();
  if (!stored) {
    return {
      text: `Още няма проверка „За редакция“. Отвори ${appUrl()}/catalog/queue?tab=za-redakcia, за да се направи.`,
      data: { rows: [] },
    };
  }
  const months = await getProductWindowMonths();
  const { recent, older } = splitByWindow(stored.rows, months);
  const rows = include_old ? stored.rows : recent;
  const s = summarize(rows);
  const stale = isStale(stored.checkedAt);
  const shown = rows.slice(0, limit).map((r) => ({
    kod: r.kod,
    name: r.name,
    sheetQty: r.sheetQty,
    liveQty: r.liveQty,
    sheetPrice: r.sheetPrice,
    livePrice: r.livePrice,
    stockRisk: r.stockRisk,
    issues: r.issues,
    productId: r.productId,
  }));
  const lines = [
    `Файл: ${stored.sheet.fileName ?? stored.sheet.title} (качен ${bgDate(stored.sheet.uploadedAt)}). Последна проверка: ${bgDate(stored.checkedAt, true)}${stale ? " (по-стара от ден; „Обнови сега“ в таблото)" : ""}.`,
    `Разлики: ${rows.length} (наличност ${s.stockDiff}, цена ${s.priceDrift}, изчерпани онлайн ${s.stockout}, продават повече от склада ${s.oversell})${include_old ? "" : `; скрити стари: ${older.length}`}.`,
    ...shown.map(
      (r) =>
        `  - ${r.name}${r.kod ? ` (Код ${r.kod})` : ""}: склад ${r.sheetQty ?? "?"} / сайт ${r.liveQty ?? "?"}, цена файл ${eur(r.sheetPrice)} / сайт ${eur(r.livePrice)}`,
    ),
  ];
  return {
    text: lines.join("\n"),
    data: { checkedAt: stored.checkedAt, stale, sheet: stored.sheet, summary: s, total: rows.length, rows: shown },
  };
}

async function blogList({ status, limit }: { status: string; limit: number }): Promise<ToolOutput> {
  const posts = (await getBlogPosts(status === "all" ? limit : 100))
    .filter((p) => status === "all" || p.status === status)
    .slice(0, limit)
    .map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      keyword: p.keyword,
      words: p.word_count,
      warnings: p.warnings?.length ?? 0,
      createdAt: p.created_at,
      publishedAt: p.published_at,
      url: p.status === "published" ? `https://drinkbring.com/article/${p.slug}` : null,
    }));
  if (posts.length === 0) return { text: "Няма статии.", data: { posts: [] } };
  return {
    text: posts
      .map(
        (p) =>
          `№${p.id} „${p.title}“: ${STATUS_BG[p.status] ?? p.status}, ${p.words} думи, ${bgDate(p.createdAt)}${p.warnings ? `, предупреждения: ${p.warnings}` : ""}${p.url ? `, ${p.url}` : ""}`,
      )
      .join("\n"),
    data: { posts },
  };
}

async function blogRead({ post_id }: { post_id: number }): Promise<ToolOutput> {
  const p = await getBlogPost(post_id);
  if (!p) return { text: "Няма такава статия.", isError: true };
  const body = stripHtml(p.body_html);
  const capped = body.length > 15000 ? `${body.slice(0, 15000)}\n[... съкратено]` : body;
  return {
    text: `№${p.id} „${p.title}“ (${STATUS_BG[p.status] ?? p.status}, ${p.word_count} думи)\nSEO заглавие: ${p.meta_title ?? "няма"}\nSEO описание: ${p.meta_description ?? "няма"}\n${p.warnings?.length ? `Предупреждения: ${p.warnings.join("; ")}\n` : ""}Редакция в таблото: ${appUrl()}/blog\n\n${capped}`,
    data: {
      id: p.id,
      title: p.title,
      status: p.status,
      metaTitle: p.meta_title,
      metaDescription: p.meta_description,
      warnings: p.warnings,
      words: p.word_count,
    },
  };
}

function currentMonth(): string {
  return `${sofiaToday().slice(0, 7)}-01`;
}

async function socialPlan({ month, week }: { month?: string; week?: number }): Promise<ToolOutput> {
  const m = parseMonth(month ?? currentMonth().slice(0, 7)) ?? currentMonth();
  const cal = buildCalendar(m);
  const plan = await getContentPlan(m);
  const weeks = cal.weeks
    .filter((w) => week == null || w.week === week)
    .map((w) => ({ week: w.week, from: w.from, to: w.to, title: w.title }));
  if (!plan) {
    return {
      text: `Планът за ${monthLabelBg(m)} още не е направен (прави се от ${appUrl()}/social/plan). Схема на месеца:\n${weeks.map((w) => `  Седмица ${w.week} (${w.from} до ${w.to}): ${w.title}`).join("\n")}`,
      data: { month: m, weeks, slots: [] },
    };
  }
  const slots = plan.slots
    .filter((s) => week == null || weekOfDate(cal, sofiaDate(s.slot_at)) === week)
    .map((s) => ({
      id: s.id,
      at: s.slot_at,
      week: weekOfDate(cal, sofiaDate(s.slot_at)),
      channels: s.channels,
      kind: s.kind,
      theme: s.theme,
      product: s.product_name,
      status: s.status,
      caption: s.caption ? (s.caption.length > 400 ? `${s.caption.slice(0, 400)}...` : s.caption) : null,
      postId: s.post_id,
    }));
  const statusBg: Record<string, string> = { planned: "планиран", drafted: "има чернова", skipped: "пропуснат" };
  const lines = [
    `План за ${monthLabelBg(m)}${week ? `, седмица ${week}` : ""}: ${slots.length} поста.`,
    ...slots.map(
      (s) =>
        `  - слот ${s.id}, ${bgDate(s.at, true)}, ${s.channels.join("/")}, ${s.theme ?? s.kind}${s.product ? `: ${s.product}` : ""} (${statusBg[s.status] ?? s.status})${s.caption ? `\n    „${s.caption}“` : ""}`,
    ),
  ];
  return { text: lines.join("\n"), data: { month: m, weeks, slots } };
}

async function newsDigest(): Promise<ToolOutput> {
  const d = await getLatestDigest();
  if (!d) return { text: "Още няма преглед на новините.", data: {} };
  const today = sofiaToday();
  const note = d.digest_date === today ? "" : `Днешният още не е готов, това е последният (${bgDate(d.digest_date)}).\n`;
  const items = (d.items ?? []).map((i) => ({
    category: i.category,
    title: i.title_bg,
    summary: i.summary_bg,
    source: i.source,
    url: i.url,
  }));
  return {
    text: `${note}${d.lead_md}\n\n${items.map((i) => `[${i.category}] ${i.title} (${i.source})\n  ${i.summary}\n  ${i.url}`).join("\n")}`,
    data: { date: d.digest_date, lead: d.lead_md, items },
  };
}

async function creditsBalance(): Promise<ToolOutput> {
  const bal = await getCreditBalance();
  if (bal == null) return { text: "Балансът не е наличен в момента.", data: { balance: null } };
  return {
    text: `Баланс: ${formatEur(bal)}. Захранва се от ${appUrl()}/credits.`,
    data: { balanceCredits: bal, balanceEur: formatEur(bal) },
  };
}

/* ------------------------------------------------------------- jobs + status */

type SceneState = {
  stage: "scene";
  taskId: string;
  batchId: string;
  rowId: string;
  product: { name: string; sku: string | null; category: string | null };
  productId: number | null;
  sceneStartedAt: string;
  slots: Record<string, string>;
  warnings: string[];
};

type GenResp = {
  ok?: boolean;
  slides?: Partial<Record<"clean" | "scene" | "brand", string>>;
  warnings?: string[];
  sourceImage?: string;
  refUsed?: string;
  brandSource?: ReviewRow["brandSlideSource"];
  brandLabel?: string;
  error?: string;
  message?: string;
  taskId?: string;
  status?: "pending" | "ready";
  url?: string;
};

/** One scene-poll through the real route. Done = row patched. */
async function pollSceneOnce(st: SceneState): Promise<{ done: boolean; result: Record<string, unknown> }> {
  if (Date.now() - Date.parse(st.sceneStartedAt) > SCENE_POLL_CEILING_MS) {
    await patchBatchRows(st.batchId, [st.rowId], () => ({ imageStatus: "ready", imageError: SCENE_CEILING_MESSAGE }));
    return { done: true, result: { ...st, stage: "done", sceneError: SCENE_CEILING_MESSAGE } };
  }
  const r = await callRoute<GenResp>(generateImagesRoute as never, {
    path: "/api/catalog/generate-images",
    body: { product: st.product, productId: st.productId, mode: "scene-poll", taskId: st.taskId },
  });
  if (r.ok && r.data?.ok) {
    if (r.data.status === "ready" && r.data.url) {
      const url = r.data.url;
      await patchBatchRows(st.batchId, [st.rowId], (row) => ({
        imageSlots: { ...row.imageSlots, scene: url },
        imageStatus: "ready",
        imageError: st.warnings.length ? st.warnings.join(" · ") : undefined,
      }));
      return { done: true, result: { ...st, stage: "done", slots: { ...st.slots, scene: url } } };
    }
    return { done: false, result: { ...st } };
  }
  if (r.data?.error || r.status === 401 || r.status === 402) {
    const msg = `сцена: ${routeError(r)}`;
    await patchBatchRows(st.batchId, [st.rowId], () => ({ imageStatus: "ready", imageError: msg }));
    return { done: true, result: { ...st, stage: "done", sceneError: msg } };
  }
  return { done: false, result: { ...st } }; // transient blip: try again later
}

function describeJob(job: McpJobRow): ToolOutput {
  const r = job.result ?? {};
  const base = { jobId: job.id, kind: job.kind, status: job.status, progress: job.progress, result: r };
  if (job.status === "failed" || job.status === "cancelled") {
    return { text: `Задачата „${job.label}“ не успя: ${job.error_message ?? "неизвестна грешка"}.`, data: base, isError: true };
  }
  if (job.status !== "ready") {
    return { text: `Задачата „${job.label}“ още тече${job.progress ? ` (${job.progress})` : ""}. Провери пак след 20-30 секунди.`, data: base };
  }
  if (job.kind === "mcp.catalog.images") {
    const slots = (r.slots ?? {}) as Record<string, string>;
    const list = Object.entries(slots).map(([k, v]) => `  - ${k}: ${v}`).join("\n");
    return {
      text: `Снимките са готови и са записани към реда.${r.sceneError ? ` Сцената: ${r.sceneError}.` : ""}\n${list}\nПрегледай и одобри в ${appUrl()}/catalog/queue`,
      data: base,
    };
  }
  if (job.kind === "mcp.catalog.describe") {
    return {
      text: `Описанието е готово и е записано към реда за преглед.\nПодзаглавие: ${r.subheading ?? ""}\n\n${r.description ?? ""}\n\nПрегледай в ${appUrl()}/catalog/queue`,
      data: base,
    };
  }
  if (job.kind === "mcp.blog.generate" || job.kind === "mcp.blog.revise") {
    return {
      text: `Статията е готова като чернова: №${r.id} „${r.title ?? ""}“, ${r.wordCount ?? "?"} думи.${Array.isArray(r.warnings) && r.warnings.length ? ` Предупреждения: ${(r.warnings as string[]).join("; ")}.` : ""} Прочети с blog_read или в ${appUrl()}/blog. Публикува се само от човек в таблото.`,
      data: base,
    };
  }
  return { text: `Задачата „${job.label}“ е готова.`, data: base };
}

async function jobStatus({ job_id }: { job_id: string }): Promise<ToolOutput> {
  const actor = actorOrThrow();
  const job = await getMcpJob(job_id, actor);
  if (!job) return { text: "Няма такава задача (или не е твоя).", isError: true };
  const st = job.result as SceneState | null;
  // A parked scene: finish it here by polling once. The stale-job sweep may have
  // flipped a long render to failed while kie.ai was still working, so a parked
  // scene is polled regardless of the row status until the 8-minute ceiling.
  if (st?.stage === "scene" && st.taskId && job.status !== "ready") {
    const p = await pollSceneOnce(st);
    if (p.done) {
      await finishJob({ id: job.id, status: "ready", result: p.result, progress: "готово" });
      return describeJob({ ...job, status: "ready", result: p.result, progress: "готово" });
    }
    return { text: "Белият фон и марката са готови, сцената още се рисува. Провери пак след 20-30 секунди.", data: { jobId: job.id, status: "running", result: st } };
  }
  return describeJob(job);
}

/* ------------------------------------------------------------ catalog drafts */

async function photoCandidates({ batch_id, row_id }: { batch_id: string; row_id: string }): Promise<ToolOutput> {
  const found = await loadRow(batch_id, row_id);
  if (!found) return { text: "Няма такъв ред в партидата.", isError: true };
  const { row } = found;
  const sb = getSupabaseAdminClient();
  const out = await competitorPhotoCandidates(
    { name: row.name, sku: row.sku, productId: row.productId ?? null },
    sb ? supabaseCompetitorPhotoDb(sb) : null,
  );
  const urls = out.candidates;
  if (!urls.length) {
    return { text: `Няма снимки от конкурентите за „${row.name}“. Може да дадеш свой адрес на снимка като source_url.`, data: { candidates: [] } };
  }
  return {
    text: `Снимки от конкурентите за „${row.name}“ (най-добрите първи):\n${urls.map((u, i) => `  ${i + 1}. ${u}`).join("\n")}`,
    data: { candidates: urls },
  };
}

const SCENE_IN_REQUEST_BUDGET_MS = 200_000;

async function generateImages(a: { batch_id: string; row_id: string; source_url?: string }): Promise<ToolOutput> {
  const actor = actorOrThrow();
  const found = await loadRow(a.batch_id, a.row_id);
  if (!found) return { text: "Няма такъв ред в партидата.", isError: true };
  const { row } = found;
  const product = { name: row.name, sku: row.sku, category: row.category };
  const productId = row.productId ?? null;
  const manualRef = a.source_url?.trim() || undefined;

  const jobId = await startMcpJob({
    actor,
    kind: "mcp.catalog.images",
    label: `Снимки · ${row.name}`,
    entityType: "review_row",
    entityId: `${a.batch_id}:${a.row_id}`,
    payload: { batchId: a.batch_id, rowId: a.row_id },
    run: async (id): Promise<JobOutcome> => {
      const started = Date.now();
      await patchBatchRows(a.batch_id, [a.row_id], () => ({
        imageStatus: "generating",
        imageError: undefined,
        imageSlots: {},
        imageUrls: undefined,
        brandSlideSource: undefined,
        brandSlideLabel: undefined,
      }));
      // Call A: fast slides (clean + brand), same as startImages in review-sheet.tsx.
      const fast = await callRoute<GenResp>(generateImagesRoute as never, {
        path: "/api/catalog/generate-images",
        body: { product, productId, slides: ["clean", "brand"], ...(manualRef ? { sourceRef: manualRef } : {}) },
      });
      if (!fast.ok || !fast.data?.ok) {
        const msg = routeError(fast);
        await patchBatchRows(a.batch_id, [a.row_id], () => ({ imageStatus: "error", imageError: msg }));
        throw new Error(msg);
      }
      const f = fast.data;
      const slots = (f.slides ?? {}) as Record<string, string>;
      await patchBatchRows(a.batch_id, [a.row_id], (r) => ({
        imageSlots: { ...r.imageSlots, ...slots },
        imageSource: f.sourceImage,
        ...(slots.brand ? { brandSlideSource: f.brandSource, brandSlideLabel: f.brandLabel } : {}),
      }));
      // Scene: async kie.ai render against the SAME source.
      const sub = await callRoute<GenResp>(generateImagesRoute as never, {
        path: "/api/catalog/generate-images",
        body: { product, productId, mode: "scene-submit", ...((f.refUsed ?? manualRef) ? { sourceRef: f.refUsed ?? manualRef } : {}) },
      });
      if (!sub.ok || !sub.data?.ok || !sub.data.taskId) {
        const msg = `сцена: ${routeError(sub)}`;
        await patchBatchRows(a.batch_id, [a.row_id], () => ({ imageStatus: "ready", imageError: msg }));
        return { done: true, result: { stage: "done", slots, sceneError: msg } };
      }
      let st: SceneState = {
        stage: "scene",
        taskId: sub.data.taskId,
        batchId: a.batch_id,
        rowId: a.row_id,
        product,
        productId,
        sceneStartedAt: new Date().toISOString(),
        slots,
        warnings: f.warnings ?? [],
      };
      await parkJob(id, st, "сцена");
      while (Date.now() - started < SCENE_IN_REQUEST_BUDGET_MS) {
        await new Promise((r) => setTimeout(r, 5_000));
        const p = await pollSceneOnce(st);
        if (p.done) return { done: true, result: p.result, progress: "готово" };
        st = p.result as SceneState;
      }
      // Still rendering: job_status keeps polling from here.
      return { done: false, result: st, progress: "сцена" };
    },
  });
  return {
    text: `Пуснах снимките за „${row.name}“ (job_id ${jobId}). Белият фон и марката стават за около минута, сцената до няколко минути. Провери с job_status. ${BATCH_RELOAD_NOTE}`,
    data: { jobId, batchId: a.batch_id, rowId: a.row_id },
  };
}

async function generateDescription(a: { batch_id: string; row_id: string }): Promise<ToolOutput> {
  const actor = actorOrThrow();
  const found = await loadRow(a.batch_id, a.row_id);
  if (!found) return { text: "Няма такъв ред в партидата.", isError: true };
  const { row } = found;
  const jobId = await startMcpJob({
    actor,
    kind: "mcp.catalog.describe",
    label: `Описание · ${row.name}`,
    entityType: "review_row",
    entityId: `${a.batch_id}:${a.row_id}`,
    payload: { batchId: a.batch_id, rowId: a.row_id },
    run: async (): Promise<JobOutcome> => {
      await patchBatchRows(a.batch_id, [a.row_id], () => ({ status: "describing", error: undefined }));
      // ONLY action "describe": it touches no store (see the route's header).
      const r = await callRoute<{ description?: string; subheading?: string | null; seoDescription?: string | null; error?: string; message?: string }>(
        approveProductRoute as never,
        {
          path: "/api/catalog/approve-product",
          body: {
            action: "describe",
            product: { name: row.name, sku: row.sku, category: row.category, specs: row.specs ?? null },
          },
        },
      );
      if (!r.ok || !r.data?.description) {
        const msg = routeError(r);
        await patchBatchRows(a.batch_id, [a.row_id], () => ({ status: "error", error: msg }));
        throw new Error(msg);
      }
      const d = r.data;
      await patchBatchRows(a.batch_id, [a.row_id], () => ({
        status: "review",
        description: d.description!,
        subheading: d.subheading ?? "",
        seoDescription: d.seoDescription ?? undefined,
      }));
      return { done: true, result: { description: d.description, subheading: d.subheading ?? null, seoDescription: d.seoDescription ?? null } };
    },
  });
  return {
    text: `Пуснах описанието за „${row.name}“ (job_id ${jobId}). Става за около минута, провери с job_status. ${BATCH_RELOAD_NOTE}`,
    data: { jobId },
  };
}

async function markRows(a: { batch_id: string; row_ids: string[]; action: MarkAction }): Promise<ToolOutput> {
  const at = new Date().toISOString();
  const patch = (): Partial<ReviewRow> => {
    switch (a.action) {
      case "duplicate":
        return { dedupMark: "duplicate" };
      case "not_duplicate":
        return { dedupMark: "not-duplicate" };
      case "hide":
        return { hidden: true, hiddenAt: at };
      case "unhide":
        return { hidden: false, hiddenAt: undefined };
    }
  };
  const res = await patchBatchRows(a.batch_id, a.row_ids, patch);
  if (!res.ok) return { text: res.changed === 0 ? "Не намерих тези редове в партидата." : "Записът не успя.", isError: true };
  const verb: Record<MarkAction, string> = {
    duplicate: "маркирани като дубликати",
    not_duplicate: "отбелязани като нови продукти",
    hide: "скрити от списъка (нищо не е изтрито)",
    unhide: "върнати в списъка",
  };
  await logActivity({
    action: "catalog.review_mark",
    entityType: "review_batch",
    entityId: a.batch_id,
    summary: `${res.changed} реда ${verb[a.action]}`,
    status: "updated",
    metadata: { action: a.action, rows: a.row_ids.slice(0, 50) },
  });
  return {
    text: `${res.changed} реда са ${verb[a.action]}.${res.missing.length ? ` Не намерих: ${res.missing.join(", ")}.` : ""} ${BATCH_RELOAD_NOTE}`,
    data: { changed: res.changed, missing: res.missing },
  };
}

/* --------------------------------------------------------------- blog drafts */

type GenResult = { ok?: boolean; id?: number | null; slug?: string; title?: string; warnings?: string[]; wordCount?: number; error?: string; message?: string };

async function blogCreateDraft(a: { topic?: string; keyword?: string; type?: string; auto: boolean }): Promise<ToolOutput> {
  const actor = actorOrThrow();
  if (!a.auto && (!a.topic || !a.keyword)) {
    return { text: "Дай тема и ключова дума, или auto: true за следващата тема от плана.", isError: true };
  }
  const body = a.auto ? { auto: true } : { topic: a.topic, keyword: a.keyword, type: a.type ?? "guide" };
  const label = a.auto ? "Статия · следваща тема от плана" : `Статия · ${a.topic}`;
  const jobId = await startMcpJob({
    actor,
    kind: "mcp.blog.generate",
    label,
    entityType: "blog_post",
    run: async (): Promise<JobOutcome> => {
      const r = await callRoute<GenResult>(blogGenerateRoute as never, { path: "/api/blog/generate", body });
      if (!r.ok || !r.data?.ok) throw new Error(routeError(r));
      return { done: true, result: { ...r.data } };
    },
  });
  return { text: `Пуснах статията като чернова (job_id ${jobId}). Отнема 1-3 минути, провери с job_status.`, data: { jobId } };
}

async function blogReviseDraft(a: { post_id: number; instructions: string }): Promise<ToolOutput> {
  const actor = actorOrThrow();
  const post = await getBlogPost(a.post_id);
  if (!post) return { text: "Няма такава статия.", isError: true };
  if (post.status === "published") {
    return { text: `Статия №${post.id} е публикувана: не се пренаписва оттук. Промени я в ${appUrl()}/blog.`, isError: true };
  }
  const jobId = await startMcpJob({
    actor,
    kind: "mcp.blog.revise",
    label: `Пренаписване · ${post.title}`,
    entityType: "blog_post",
    entityId: String(post.id),
    run: async (): Promise<JobOutcome> => {
      const r = await callRoute<GenResult>(blogReviseRoute as never, {
        path: `/api/blog/${post.id}/revise`,
        body: { instructions: a.instructions },
        params: { id: String(post.id) },
      });
      if (!r.ok || !r.data?.ok) throw new Error(routeError(r));
      return { done: true, result: { ...r.data, id: post.id } };
    },
  });
  return { text: `Пуснах пренаписването на №${post.id} (job_id ${jobId}). Отнема 1-3 минути, провери с job_status.`, data: { jobId } };
}

async function blogEditText(a: {
  post_id: number;
  find?: string;
  replace?: string;
  meta_title?: string;
  meta_description?: string;
}): Promise<ToolOutput> {
  const post = await getBlogPost(a.post_id);
  if (!post) return { text: "Няма такава статия.", isError: true };
  if (post.status === "published") {
    return { text: `Статия №${post.id} е публикувана: поправките се правят в ${appUrl()}/blog.`, isError: true };
  }
  const body: Record<string, unknown> = {};
  if (a.find != null) {
    if (a.replace == null) return { text: "Липсва replace (с какво да заменя).", isError: true };
    if (/[<>]/.test(a.find) || /[<>]/.test(a.replace)) {
      return { text: "Търсеният и новият текст трябва да са без HTML (без < и >).", isError: true };
    }
    const count = post.body_html.split(a.find).length - 1;
    if (count !== 1) {
      return {
        text: count === 0 ? "Не намерих точно този текст в статията (може да е разделен от форматиране)." : `Текстът се среща ${count} пъти: дай по-дълъг откъс, който е уникален.`,
        isError: true,
      };
    }
    body.body_html = post.body_html.replace(a.find, () => a.replace!);
  }
  if (a.meta_title != null) body.meta_title = a.meta_title;
  if (a.meta_description != null) body.meta_description = a.meta_description;
  if (Object.keys(body).length === 0) return { text: "Няма какво да се промени.", isError: true };

  // Same save path as the inline editor (sanitiser, polish, word count, [ДАННИ] warning).
  const r = await callRoute<{ ok?: boolean; error?: string; post?: { word_count?: number } }>(blogPatchRoute as never, {
    method: "PATCH",
    path: `/api/blog/${post.id}`,
    body,
    params: { id: String(post.id) },
  });
  if (!r.ok) return { text: `Записът не успя: ${routeError(r)}`, isError: true };
  await logActivity({
    action: "blog.edit",
    entityType: "blog_post",
    entityId: post.id,
    entityLabel: post.title,
    summary: `Поправка от Claude: ${Object.keys(body).join(", ")}`,
    status: "updated",
    metadata: { fields: Object.keys(body) },
  });
  return { text: `Поправката в №${post.id} е записана (още е чернова).`, data: { postId: post.id, fields: Object.keys(body) } };
}

/* -------------------------------------------------------------- social + requests */

async function socialDraftFromSlot(a: { slot_id: number; channels?: string[] }): Promise<ToolOutput> {
  const r = await callRoute<{ ok?: boolean; post_ids?: number[]; channels?: string[]; error?: string }>(socialPlanDraftRoute as never, {
    path: "/api/social/plan/draft",
    body: { slot_id: a.slot_id, ...(a.channels ? { channels: a.channels } : {}) },
  });
  if (!r.ok) return { text: `Черновата не стана: ${routeError(r)}`, isError: true };
  return {
    text: `Готово: чернови за ${r.data?.channels?.join(", ")} (публикации №${r.data?.post_ids?.join(", ")}). Снимката и одобрението са в ${appUrl()}/social. Нищо не е публикувано.`,
    data: { postIds: r.data?.post_ids ?? [], channels: r.data?.channels ?? [] },
  };
}

async function createChangeRequest(a: {
  kind: "bug" | "change" | "idea";
  title: string;
  body: string;
  page_path?: string;
  priority: "normal" | "high";
}): Promise<ToolOutput> {
  const sb = getSupabaseAdminClient();
  if (sb) {
    const { error } = await sb.from("change_requests").select("id", { head: true, count: "exact" }).limit(1);
    if (isMissingTableError(error)) return { text: CHANGE_REQUESTS_MISSING, isError: true };
  }
  const r = await callRoute<{ ok?: boolean; request?: { id: number; title: string }; error?: string }>(requestsRoute as never, {
    path: "/api/requests",
    body: { kind: a.kind, title: a.title, body: a.body, page_path: a.page_path ?? null, page_title: "Claude", priority: a.priority },
  });
  if (!r.ok) {
    if (isMissingTableError({ message: r.data?.error })) return { text: CHANGE_REQUESTS_MISSING, isError: true };
    return { text: `Заявката не е записана: ${routeError(r)}`, isError: true };
  }
  const id = r.data?.request?.id;
  return {
    text: `Заявката е пусната (№${id}): „${a.title}“. Anchor Media ще я прегледа. Следи я в ${appUrl()}/requests/${id}.`,
    data: { requestId: id },
  };
}

export const realDeps: McpDeps = {
  competitorPrices,
  findProduct,
  approvalOverview,
  reviewRows,
  zaRedakcia,
  blogList: (a) => blogList(a),
  blogRead,
  socialPlan,
  newsDigest,
  creditsBalance,
  jobStatus,
  photoCandidates,
  generateImages,
  generateDescription,
  markRows,
  blogCreateDraft,
  blogReviseDraft,
  blogEditText,
  socialDraftFromSlot,
  createChangeRequest,
};
