/**
 * Browser side of the blog hero + cover render: submit once, then poll
 * /api/blog/[id]/image every 5s until both images are stored (10-minute
 * ceiling), via the same driver as the catalog scene (scene-poll.ts). Each
 * request is short, so a slow kie.ai queue never times out a request.
 *
 * Throws a {@link BlogImageError} with a plain-Bulgarian message (the server's
 * own reason when it gave one) and the HTTP status (402 = no credits).
 */
import { runAsyncScene, ScenePollFailure } from "@/lib/scene-poll";

export const BLOG_IMAGE_CEILING_MS = 10 * 60_000;
export const BLOG_IMAGE_CEILING_MESSAGE =
  "Снимките за статията не станаха за 10 минути, kie.ai е натоварен. Пробвай пак след малко.";

export class BlogImageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type Resp = {
  ok?: boolean;
  status?: "submitted" | "pending" | "ready";
  job?: string;
  hero_url?: string;
  thumbnail_url?: string;
  error?: string;
};

const READY = "ready:";

export async function runBlogImages(
  postId: number,
  deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<{ heroUrl: string; thumbnailUrl: string }> {
  const f = deps.fetch ?? fetch;
  const post = async (body: Record<string, unknown>) => {
    const res = await f(`/api/blog/${postId}/image`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    let data: Resp;
    try {
      data = (await res.json()) as Resp;
    } catch {
      // Not JSON (cold start, gateway page): a network blip, the driver retries polls.
      throw new Error(`HTTP ${res.status}`);
    }
    if (!res.ok || !data.ok) {
      throw new BlogImageError(data.error || "Снимките не се получиха. Пробвай пак след малко.", res.status);
    }
    return data;
  };

  let thumb = "";
  try {
    const r = await runAsyncScene({
      submit: async () => {
        const d = await post({ mode: "submit" });
        // OpenAI mode finishes inside submit: hand the result straight to poll.
        if (d.status === "ready") {
          thumb = d.thumbnail_url ?? "";
          return { taskId: `${READY}${d.hero_url ?? ""}` };
        }
        if (!d.job) throw new BlogImageError("Сървърът не върна задача за снимките. Пробвай пак.");
        return { taskId: d.job };
      },
      poll: async (taskId) => {
        if (taskId.startsWith(READY)) return { status: "ready", url: taskId.slice(READY.length) };
        let d: Resp;
        try {
          d = await post({ mode: "poll", job: taskId });
        } catch (e) {
          // A real server-side failure is final; anything else is a blip.
          if (e instanceof BlogImageError) throw new ScenePollFailure(e.message);
          throw e;
        }
        if (d.status === "ready") {
          thumb = d.thumbnail_url ?? "";
          return { status: "ready", url: d.hero_url ?? "" };
        }
        return { status: "pending", taskId: d.job };
      },
      sleep: deps.sleep,
      now: deps.now,
      ceilingMs: BLOG_IMAGE_CEILING_MS,
      ceilingMessage: BLOG_IMAGE_CEILING_MESSAGE,
    });
    return { heroUrl: r.url, thumbnailUrl: thumb || r.url };
  } catch (e) {
    if (e instanceof BlogImageError) throw e;
    throw new BlogImageError((e as Error).message);
  }
}
