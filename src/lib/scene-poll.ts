/**
 * Client-side driver for the async catalog scene (route modes "scene-submit" /
 * "scene-poll" in /api/catalog/generate-images). Submits once, then polls every
 * few seconds until the render is ready, failed, or a client-side ceiling passes.
 * Each request is short, so a slow kie.ai render never holds one request open.
 *
 * Pure (fetching, sleeping and the clock are injected) so it is unit-testable.
 *
 * Also drives the blog hero + cover and the social post renders (same kie.ai
 * submit/poll shape): those pass their own `ceilingMessage`, and a poll may hand
 * back a replacement `taskId` (e.g. the blog re-submits text-only when kie can't
 * fetch the reference photos), which the driver then keeps polling.
 */

export const SCENE_POLL_INTERVAL_MS = 5_000;
export const SCENE_POLL_CEILING_MS = 8 * 60_000;
/** Poll requests that throw (network blip, cold start) are retried this many
 *  times in a row before giving up. A real kie failure is NOT retried. */
export const SCENE_POLL_MAX_NETWORK_ERRORS = 4;

export const SCENE_CEILING_MESSAGE = "Сцената не стана за 8 минути, kie.ai е натоварен. Пробвай пак.";

export type SceneSubmitResult = { taskId: string; refUsed?: string; sourceImage?: string };
export type ScenePollResult = { status: "pending"; taskId?: string } | { status: "ready"; url: string };

export type SceneDriverDeps = {
  /** POST mode "scene-submit". Throws on failure (HTTP error / ok:false). */
  submit: () => Promise<SceneSubmitResult>;
  /** POST mode "scene-poll". Throws a {@link ScenePollFailure} when the server
   *  reports a real failure; any other throw is treated as a network blip. */
  poll: (taskId: string) => Promise<ScenePollResult>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
  ceilingMs?: number;
  /** Message thrown when the ceiling passes (default: the catalog scene's). */
  ceilingMessage?: string;
};

/** A definitive failure reported by the server (kie failed, rehost failed, ...). */
export class ScenePollFailure extends Error {}

export type SceneDriverResult = { url: string; refUsed?: string; sourceImage?: string };

export async function runAsyncScene(deps: SceneDriverDeps): Promise<SceneDriverResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const interval = deps.intervalMs ?? SCENE_POLL_INTERVAL_MS;
  const ceiling = deps.ceilingMs ?? SCENE_POLL_CEILING_MS;

  const started = now();
  const sub = await deps.submit();
  let taskId = sub.taskId;
  let networkErrors = 0;
  let first = true;
  for (;;) {
    // The glossy path returns a `ready:<url>` sentinel, so poll at once the first
    // time; afterwards wait between polls.
    if (!first) {
      if (now() - started >= ceiling) throw new Error(deps.ceilingMessage ?? SCENE_CEILING_MESSAGE);
      await sleep(interval);
    }
    first = false;
    let r: ScenePollResult;
    try {
      r = await deps.poll(taskId);
      networkErrors = 0;
    } catch (e) {
      if (e instanceof ScenePollFailure) throw e;
      networkErrors += 1;
      if (networkErrors > SCENE_POLL_MAX_NETWORK_ERRORS) throw e;
      continue;
    }
    if (r.status === "ready") return { url: r.url, refUsed: sub.refUsed, sourceImage: sub.sourceImage };
    if (r.taskId) taskId = r.taskId;
  }
}
