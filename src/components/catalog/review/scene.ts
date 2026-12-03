/** Asks for the „Сцена“ picture and waits for it (kie.ai can take minutes). */
import { runAsyncScene, ScenePollFailure, type SceneDriverResult } from "@/lib/scene-poll";

/* ---------------------------------------------------------------------------
   Async scene (kie.ai). Submit once, then poll every ~5s until ready, failed,
   or the 8-minute ceiling (src/lib/scene-poll.ts). Each request is short, so a
   slow kie render never times out a request. `sourceRef` is the same source the
   fast slides used, so the bottle stays consistent.
--------------------------------------------------------------------------- */
export async function generateSceneAsync(
  product: { name: string; sku?: string | null; category?: string | null },
  productId: number | null,
  sourceRef: string | undefined,
): Promise<SceneDriverResult> {
  type Resp = {
    ok?: boolean;
    error?: string;
    taskId?: string;
    refUsed?: string;
    sourceImage?: string;
    status?: "pending" | "ready";
    url?: string;
  };
  const post = async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/catalog/generate-images", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product, productId, ...payload }),
    });
    const data = (await res.json().catch(() => null)) as Resp | null;
    return { res, data };
  };
  return runAsyncScene({
    submit: async () => {
      const { res, data } = await post({ mode: "scene-submit", ...(sourceRef ? { sourceRef } : {}) });
      if (!res.ok || !data?.ok || !data.taskId) throw new Error(data?.error || `HTTP ${res.status}`);
      return { taskId: data.taskId, refUsed: data.refUsed, sourceImage: data.sourceImage };
    },
    poll: async (taskId) => {
      const { res, data } = await post({ mode: "scene-poll", taskId });
      if (res.ok && data?.ok) {
        if (data.status === "ready" && data.url) return { status: "ready", url: data.url };
        return { status: "pending" };
      }
      // Our route answered with a reason (kie failed, not allowed, ...): final.
      // A bare HTTP error with no JSON (gateway blip, cold start) is retried.
      if (data?.error || res.status === 401 || res.status === 402) {
        throw new ScenePollFailure(data?.error || `HTTP ${res.status}`);
      }
      throw new Error(`HTTP ${res.status}`);
    },
  });
}
