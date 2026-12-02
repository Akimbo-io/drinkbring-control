/**
 * Catalog scene on kie.ai, async: the provider switch (CATALOG_AI_PROVIDER) and
 * the client submit→poll driver (ceiling, failures, network blips). No network,
 * no AI calls.
 *
 *   npx tsx --test scripts/_scene-kie-async.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogAiProvider } from "../src/lib/catalog-ai-provider";
import {
  runAsyncScene,
  ScenePollFailure,
  SCENE_CEILING_MESSAGE,
  SCENE_POLL_INTERVAL_MS,
  SCENE_POLL_CEILING_MS,
  type ScenePollResult,
} from "../src/lib/scene-poll";

test("provider defaults to kie (no OpenAI attempt)", () => {
  assert.equal(catalogAiProvider({}), "kie");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "" }), "kie");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "kie" }), "kie");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "something-else" }), "kie");
});

test("provider openai is opt-in", () => {
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: "openai" }), "openai");
  assert.equal(catalogAiProvider({ CATALOG_AI_PROVIDER: " OpenAI " }), "openai");
});

/** Fake clock: sleep advances time instantly. */
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), get t() { return t; } };
}

test("polls every 5s until ready, passes the source ref through", async () => {
  const clock = fakeClock();
  const answers: ScenePollResult[] = [
    { status: "pending" },
    { status: "pending" },
    { status: "ready", url: "https://x/scene.png" },
  ];
  let polls = 0;
  const r = await runAsyncScene({
    submit: async () => ({ taskId: "t1", refUsed: "https://x/ref.png", sourceImage: "https://src" }),
    poll: async (id) => {
      assert.equal(id, "t1");
      return answers[polls++];
    },
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(r.url, "https://x/scene.png");
  assert.equal(r.refUsed, "https://x/ref.png");
  assert.equal(r.sourceImage, "https://src");
  assert.equal(polls, 3);
  // First poll is immediate (glossy `ready:` sentinel resolves at once), then 5s gaps.
  assert.equal(clock.t, 2 * SCENE_POLL_INTERVAL_MS);
});

test("gives up at the 8-minute ceiling with the Bulgarian message", async () => {
  assert.equal(SCENE_POLL_CEILING_MS, 8 * 60_000);
  const clock = fakeClock();
  let polls = 0;
  await assert.rejects(
    runAsyncScene({
      submit: async () => ({ taskId: "t2" }),
      poll: async () => {
        polls++;
        return { status: "pending" };
      },
      now: clock.now,
      sleep: clock.sleep,
    }),
    (e: Error) => e.message === SCENE_CEILING_MESSAGE,
  );
  assert.ok(clock.t <= SCENE_POLL_CEILING_MS, "never sleeps past the ceiling");
  assert.ok(polls >= 90 && polls <= 100, `about one poll per 5s (${polls})`);
});

test("a server-reported failure stops polling at once", async () => {
  const clock = fakeClock();
  let polls = 0;
  await assert.rejects(
    runAsyncScene({
      submit: async () => ({ taskId: "t3" }),
      poll: async () => {
        polls++;
        throw new ScenePollFailure("kie generation failed");
      },
      now: clock.now,
      sleep: clock.sleep,
    }),
    /kie generation failed/,
  );
  assert.equal(polls, 1);
});

test("network blips are retried, then the scene still lands", async () => {
  const clock = fakeClock();
  let polls = 0;
  const r = await runAsyncScene({
    submit: async () => ({ taskId: "t4" }),
    poll: async () => {
      polls++;
      if (polls <= 2) throw new Error("fetch failed");
      return { status: "ready", url: "u" };
    },
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(r.url, "u");
  assert.equal(polls, 3);
});

test("too many network errors in a row give up", async () => {
  const clock = fakeClock();
  await assert.rejects(
    runAsyncScene({
      submit: async () => ({ taskId: "t5" }),
      poll: async () => {
        throw new Error("HTTP 504");
      },
      now: clock.now,
      sleep: clock.sleep,
    }),
    /HTTP 504/,
  );
});

test("a failed submit never polls", async () => {
  let polls = 0;
  await assert.rejects(
    runAsyncScene({
      submit: async () => {
        throw new Error("Няма достатъчно средства");
      },
      poll: async () => {
        polls++;
        return { status: "pending" };
      },
    }),
    /Няма достатъчно средства/,
  );
  assert.equal(polls, 0);
});
