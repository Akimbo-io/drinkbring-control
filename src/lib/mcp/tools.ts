/**
 * The Claude connector's tool registry: names, Bulgarian descriptions, input
 * schemas and the server instructions. No business logic and no I/O here: each
 * tool hands its validated input to a `McpDeps` function (src/lib/mcp/deps.ts
 * wires those to the existing lib functions and API routes). That split lets
 * the unit tests (scripts/_mcp-server.test.mts) run the whole MCP protocol
 * against fake deps, with no database and no network.
 *
 * Deliberately NOT here (and the instructions tell Claude so): changing prices,
 * creating or updating products in CloudCart, publishing blog or social posts,
 * flipping live mode, deleting anything. Those stay with a human in the dashboard.
 */
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runAsActor, type RequestActor } from "@/lib/request-actor";

/** What every dep returns: readable text for Claude, plus optional JSON. */
export type ToolOutput = { text: string; data?: Record<string, unknown>; isError?: boolean };

export const REVIEW_GROUPS = [
  "all",
  "changed",
  "ready",
  "new",
  "possible",
  "duplicate",
  "existing",
  "created",
  "hidden",
] as const;
export type ReviewGroupFilter = (typeof REVIEW_GROUPS)[number];

export const MARK_ACTIONS = ["duplicate", "not_duplicate", "hide", "unhide"] as const;
export type MarkAction = (typeof MARK_ACTIONS)[number];

export const BLOG_POST_TYPES = ["guide", "roundup", "recipe"] as const;

export type McpDeps = {
  competitorPrices(a: { query: string }): Promise<ToolOutput>;
  findProduct(a: { query: string; limit: number }): Promise<ToolOutput>;
  approvalOverview(): Promise<ToolOutput>;
  reviewRows(a: { batch_id: string; group: ReviewGroupFilter; search?: string; limit: number; offset: number }): Promise<ToolOutput>;
  zaRedakcia(a: { limit: number; include_old: boolean }): Promise<ToolOutput>;
  blogList(a: { status: "all" | "draft" | "in_review" | "published"; limit: number }): Promise<ToolOutput>;
  blogRead(a: { post_id: number }): Promise<ToolOutput>;
  socialPlan(a: { month?: string; week?: number }): Promise<ToolOutput>;
  newsDigest(): Promise<ToolOutput>;
  creditsBalance(): Promise<ToolOutput>;
  jobStatus(a: { job_id: string }): Promise<ToolOutput>;
  photoCandidates(a: { batch_id: string; row_id: string }): Promise<ToolOutput>;
  generateImages(a: { batch_id: string; row_id: string; source_url?: string }): Promise<ToolOutput>;
  generateDescription(a: { batch_id: string; row_id: string }): Promise<ToolOutput>;
  markRows(a: { batch_id: string; row_ids: string[]; action: MarkAction }): Promise<ToolOutput>;
  blogCreateDraft(a: { topic?: string; keyword?: string; type?: string; auto: boolean }): Promise<ToolOutput>;
  blogReviseDraft(a: { post_id: number; instructions: string }): Promise<ToolOutput>;
  blogEditText(a: { post_id: number; find?: string; replace?: string; meta_title?: string; meta_description?: string }): Promise<ToolOutput>;
  socialDraftFromSlot(a: { slot_id: number; channels?: string[] }): Promise<ToolOutput>;
  createChangeRequest(a: { kind: "bug" | "change" | "idea"; title: string; body: string; page_path?: string; priority: "normal" | "high" }): Promise<ToolOutput>;
};

type ToolDef = {
  name: string;
  title: string;
  description: string;
  /** Read-only tools touch nothing; draft tools write only inside the dashboard. */
  kind: "read" | "draft";
  /** True when the tool can spend credits (AI call). */
  paid?: boolean;
  inputSchema: z.ZodRawShape;
  run: (deps: McpDeps, args: Record<string, unknown>) => Promise<ToolOutput>;
};

const batchId = z.string().uuid().describe("id на партидата за одобрение (от catalog_approval_overview)");
const rowId = z.string().min(1).max(40).describe("id на реда в партидата, напр. r12 (от catalog_review_rows)");
const postId = z.number().int().positive().describe("номер на статията (от blog_list)");

export const TOOL_DEFS: ToolDef[] = [
  /* ------------------------------ read ------------------------------ */
  {
    name: "competitor_prices",
    title: "Цени при конкурентите",
    kind: "read",
    description:
      "Търси продукт по име или Код и връща нашата цена, цената във всеки магазин-конкурент с дата на проверката, и предложение за цена по правилата (само предложение, нищо не се сменя). Текст в \"кавички\" търси точно тази фраза; обем като 0.7 или 700мл трябва да съвпада. Показва и оферти на бутилки, които ние не продаваме.",
    inputSchema: {
      query: z.string().trim().min(2).max(80).describe("име или Код, напр. \"Macallan 12\" или чивас 18"),
    },
    run: (d, a) => d.competitorPrices(a as { query: string }),
  },
  {
    name: "find_product",
    title: "Продукт в магазина",
    kind: "read",
    description:
      "Намира продукт в копието на магазина (синхронизира се всяка нощ) по име или Код: наличност, цена, активен ли е, кога е променян последно и дали ботовете го обработват (последните N месеца или с наличност).",
    inputSchema: {
      query: z.string().trim().min(2).max(80).describe("име или Код"),
      limit: z.number().int().min(1).max(20).default(8),
    },
    run: (d, a) => d.findProduct(a as { query: string; limit: number }),
  },
  {
    name: "catalog_approval_overview",
    title: "За одобрение: преглед",
    kind: "read",
    description:
      "Партидите в „За одобрение“, които още чакат, с броя редове по групи: Нови, Възможен дубликат, Дубликати, „За редакция“ (вече в магазина, с промяна), Готови, Скрити.",
    inputSchema: {},
    run: (d) => d.approvalOverview(),
  },
  {
    name: "catalog_review_rows",
    title: "За одобрение: редове",
    kind: "read",
    description:
      "Редовете на една партида от една група (new = Нови, possible = Възможен дубликат, duplicate = Дубликати, changed = За редакция, ready = Готови, existing = вече в магазина без промяна, created = създадени, hidden = скрити, all = всички видими). Връща id на реда за другите инструменти.",
    inputSchema: {
      batch_id: batchId,
      group: z.enum(REVIEW_GROUPS).default("all"),
      search: z.string().trim().max(80).optional().describe("филтър по име или Код"),
      limit: z.number().int().min(1).max(100).default(30),
      offset: z.number().int().min(0).default(0),
    },
    run: (d, a) => d.reviewRows(a as Parameters<McpDeps["reviewRows"]>[0]),
  },
  {
    name: "za_redakcia_list",
    title: "За редакция",
    kind: "read",
    description:
      "Списъкът „За редакция“: продукти от последния качен файл със стоки, при които наличността или цената в магазина се различава от файла. Показва и кога е проверено последно (проверката се обновява веднъж на ден или с „Обнови сега“ в таблото).",
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(30),
      include_old: z.boolean().default(false).describe("true = покажи и старите продукти без наличност"),
    },
    run: (d, a) => d.zaRedakcia(a as { limit: number; include_old: boolean }),
  },
  {
    name: "blog_list",
    title: "Блог: статии",
    kind: "read",
    description: "Статиите в блога с техния статус (чернова, за преглед, публикувана), брой думи и дата.",
    inputSchema: {
      status: z.enum(["all", "draft", "in_review", "published"]).default("all"),
      limit: z.number().int().min(1).max(50).default(15),
    },
    run: (d, a) => d.blogList(a as Parameters<McpDeps["blogList"]>[0]),
  },
  {
    name: "blog_read",
    title: "Блог: прочети статия",
    kind: "read",
    description: "Цялата статия като текст, плюс SEO заглавие, SEO описание и предупреждения.",
    inputSchema: { post_id: postId },
    run: (d, a) => d.blogRead(a as { post_id: number }),
  },
  {
    name: "social_plan",
    title: "Социални: план",
    kind: "read",
    description:
      "Планът за социалните мрежи за месец (или една седмица от него): кой пост в кой ден и час, канали, тема, продукт, статус (планиран, има чернова, пропуснат) и текстът. Връща id на слота за social_draft_from_slot.",
    inputSchema: {
      month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("ГГГГ-ММ, по подразбиране текущият месец"),
      week: z.number().int().min(1).max(6).optional().describe("само тази седмица от плана (1-5)"),
    },
    run: (d, a) => d.socialPlan(a as { month?: string; week?: number }),
  },
  {
    name: "news_digest_today",
    title: "Новини за деня",
    kind: "read",
    description: "Днешният преглед на новините от бранша (или последният готов, ако днешният още не е излязъл).",
    inputSchema: {},
    run: (d) => d.newsDigest(),
  },
  {
    name: "credits_balance",
    title: "Баланс",
    kind: "read",
    description: "Колко средства има в баланса на таблото за AI действията.",
    inputSchema: {},
    run: (d) => d.creditsBalance(),
  },
  {
    name: "job_status",
    title: "Статус на задача",
    kind: "read",
    description:
      "Проверява докъде е стигнала дълга задача (снимки, описание, статия). Питай на всеки 20-30 секунди, докато стане готова.",
    inputSchema: { job_id: z.string().uuid().describe("id от инструмента, който пусна задачата") },
    run: (d, a) => d.jobStatus(a as { job_id: string }),
  },

  /* -------------------- drafts (inside the dashboard only) -------------------- */
  {
    name: "catalog_photo_candidates",
    title: "Снимки: кандидати",
    kind: "read",
    description:
      "Безплатно: снимки на същата бутилка от магазините-конкуренти, подходящи като изходна снимка за реда. Подай избрания адрес като source_url на catalog_generate_images.",
    inputSchema: { batch_id: batchId, row_id: rowId },
    run: (d, a) => d.photoCandidates(a as { batch_id: string; row_id: string }),
  },
  {
    name: "catalog_generate_images",
    title: "Снимки: направи 3-те",
    kind: "draft",
    paid: true,
    description:
      "Прави трите снимки за ред от „За одобрение“ (бял фон, марка, сцена), както бутона в таблото. Струва пари от баланса. Връща job_id веднага; сцената отнема до няколко минути, следи с job_status. Снимките се записват към реда, в магазина не се качва нищо.",
    inputSchema: {
      batch_id: batchId,
      row_id: rowId,
      source_url: z.string().url().max(1000).optional().describe("изходна снимка (напр. от catalog_photo_candidates)"),
    },
    run: (d, a) => d.generateImages(a as { batch_id: string; row_id: string; source_url?: string }),
  },
  {
    name: "catalog_generate_description",
    title: "Описание: напиши",
    kind: "draft",
    paid: true,
    description:
      "Пише AI описание, подзаглавие и SEO описание за ред от „За одобрение“, както бутона в таблото. Струва пари от баланса. Връща job_id; следи с job_status. Текстът се записва към реда за преглед, в магазина не се качва нищо.",
    inputSchema: { batch_id: batchId, row_id: rowId },
    run: (d, a) => d.generateDescription(a as { batch_id: string; row_id: string }),
  },
  {
    name: "catalog_mark_rows",
    title: "За одобрение: маркирай",
    kind: "draft",
    description:
      "Маркира редове: duplicate = дубликат (няма да се създаде), not_duplicate = нов продукт, hide = скрий от списъка, unhide = върни. Само флаг в партидата, нищо не се трие и магазинът не се пипа.",
    inputSchema: {
      batch_id: batchId,
      row_ids: z.array(rowId).min(1).max(200),
      action: z.enum(MARK_ACTIONS),
    },
    run: (d, a) => d.markRows(a as { batch_id: string; row_ids: string[]; action: MarkAction }),
  },
  {
    name: "blog_create_draft",
    title: "Блог: нова чернова",
    kind: "draft",
    paid: true,
    description:
      "Пише нова статия като ЧЕРНОВА по тема и ключова дума (или auto: true = следващата тема от плана). Струва пари от баланса (колкото бутона „Нова статия“). Отнема 1-3 минути: връща job_id, следи с job_status. Публикуването е само от човек в таблото.",
    inputSchema: {
      topic: z.string().trim().min(3).max(200).optional().describe("тема/заглавие на статията"),
      keyword: z.string().trim().min(2).max(100).optional().describe("основна ключова дума за SEO"),
      type: z.enum(BLOG_POST_TYPES).optional().describe("guide = ръководство, roundup = класация, recipe = рецепта/коктейл; по подразбиране guide"),
      auto: z.boolean().default(false),
    },
    run: (d, a) => d.blogCreateDraft(a as Parameters<McpDeps["blogCreateDraft"]>[0]),
  },
  {
    name: "blog_revise_draft",
    title: "Блог: пренапиши с AI",
    kind: "draft",
    paid: true,
    description:
      "Пренаписва чернова по указания („по-кратко“, „добави абзац за сервиране“), като „Пренапиши с AI“ в таблото. Струва пари. Връща job_id. Публикувани статии не се пипат.",
    inputSchema: {
      post_id: postId,
      instructions: z.string().trim().min(3).max(2000),
    },
    run: (d, a) => d.blogReviseDraft(a as { post_id: number; instructions: string }),
  },
  {
    name: "blog_edit_text",
    title: "Блог: ръчна поправка",
    kind: "draft",
    description:
      "Безплатна точна поправка в чернова: заменя един текст с друг (find трябва да се среща точно веднъж и без HTML) и/или сменя SEO заглавието и SEO описанието. Минава през същата проверка на HTML като редактора. Само за чернови и статии за преглед.",
    inputSchema: {
      post_id: postId,
      find: z.string().min(2).max(1000).optional(),
      replace: z.string().max(2000).optional(),
      meta_title: z.string().trim().min(5).max(300).optional(),
      meta_description: z.string().trim().min(10).max(600).optional(),
    },
    run: (d, a) => d.blogEditText(a as Parameters<McpDeps["blogEditText"]>[0]),
  },
  {
    name: "social_draft_from_slot",
    title: "Социални: чернова от плана",
    kind: "draft",
    description:
      "Прави ЧЕРНОВИ пост (по един на канал) от слот в плана, с текста от плана и препоръчания час. Безплатно. Публикуването става само след одобрение в таблото.",
    inputSchema: {
      slot_id: z.number().int().positive().describe("id на слота от social_plan"),
      channels: z.array(z.enum(["facebook", "instagram", "tiktok"])).min(1).max(3).optional(),
    },
    run: (d, a) => d.socialDraftFromSlot(a as { slot_id: number; channels?: string[] }),
  },
  {
    name: "create_change_request",
    title: "Заяви промяна",
    kind: "draft",
    description:
      "Пуска заявка към Anchor Media („Заяви промяна“): грешка, промяна или идея за таблото. Anchor я преглежда, преди да се прави каквото и да е.",
    inputSchema: {
      kind: z.enum(["bug", "change", "idea"]).default("change"),
      title: z.string().trim().min(4).max(140),
      body: z.string().trim().min(10).max(4000),
      page_path: z.string().startsWith("/").max(300).optional().describe("страницата в таблото, напр. /competitors"),
      priority: z.enum(["normal", "high"]).default("normal"),
    },
    run: (d, a) => d.createChangeRequest(a as Parameters<McpDeps["createChangeRequest"]>[0]),
  },
];

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);

/** Actions that must never become tools (asserted by the tests). */
export const EXCLUDED_CAPABILITIES = [
  "set_price",
  "update_price",
  "change_price",
  "apply_price",
  "publish",
  "live_mode",
  "delete",
  "remove",
  "create_product",
  "update_product",
  "push",
  "revert",
  "topup",
] as const;

export function serverInstructions(appUrl: string): string {
  const u = appUrl.replace(/\/$/, "");
  return `Табло на DrinkBring (онлайн магазин за алкохол и шоколад). Отговаряй на потребителя на български, кратко и на разбираем език.

Какво можеш: да четеш цени при конкурентите и предложения за цена, продукти от магазина, „За одобрение“ и „За редакция“, блога, плана за социалните мрежи, новините за деня и баланса; да правиш чернови вътре в таблото: снимки и описание за ред от „За одобрение“, чернова на статия, поправка в чернова, чернова на социален пост от плана, маркиране на редове като дубликат/нов/скрит, заявка към Anchor Media.

Какво НЕ можеш (нарочно): да сменяш цени, да създаваш или променяш продукти в магазина, да публикуваш статии или постове, да превключваш режим „на живо“, да триеш каквото и да е. Тези неща прави човек в таблото: дай линк (цени: ${u}/competitors, одобрение: ${u}/catalog/queue, блог: ${u}/blog, социални: ${u}/social/plan, настройки: ${u}/settings).

Инструментите с AI (снимки, описание, статия, пренаписване) харчат пари от баланса: преди да ги пуснеш, кажи на потребителя и изчакай съгласие. Дългите задачи връщат job_id: проверявай с job_status на 20-30 секунди. Предложенията за цена са само предложения.

English: DrinkBring dashboard tools. Reply in Bulgarian. Read tools are free. Draft tools only write inside the dashboard (review rows, blog drafts, social drafts, change requests). Price changes, CloudCart product writes, publishing, live-mode and deletes are intentionally not available: send the user to the dashboard link above. Ask before running paid AI tools; poll long jobs with job_status.`;
}

export const SERVER_INFO = { name: "drinkbring-dashboard", version: "1.0.0" };

function toResult(out: ToolOutput) {
  return {
    content: [{ type: "text" as const, text: out.text }],
    ...(out.data ? { structuredContent: out.data } : {}),
    ...(out.isError ? { isError: true } : {}),
  };
}

/** A fresh server for one request (stateless transport), bound to the actor. */
export function buildMcpServer(deps: McpDeps, actor: RequestActor, appUrl: string): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: serverInstructions(appUrl) });
  for (const def of TOOL_DEFS) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: {
          title: def.title,
          readOnlyHint: def.kind === "read",
          destructiveHint: false,
          idempotentHint: def.kind === "read",
          openWorldHint: false,
        },
      },
      // Each call runs AS the member behind the link (src/lib/request-actor.ts),
      // explicitly, so it does not depend on how the transport schedules work.
      (async (args: Record<string, unknown>) => {
        try {
          return toResult(await runAsActor(actor, () => def.run(deps, args ?? {})));
        } catch (e) {
          return toResult({
            text: `Грешка: ${(e as Error).message || "нещо се обърка"}. Опитай пак или провери в таблото: ${appUrl}`,
            isError: true,
          });
        }
      }) as never,
    );
  }
  return server;
}
