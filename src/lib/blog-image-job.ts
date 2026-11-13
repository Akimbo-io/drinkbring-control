/**
 * The token for an in-flight blog hero + cover render on kie.ai. Stateless: it
 * carries everything pollPostImages needs, so the browser (blog screen) or the
 * cron log (cron_runs.summary.healed.job) can hold it between polls and no new
 * table is needed. Opaque base64url JSON. Pure, unit-tested.
 */
export type BlogJob = {
  /** blog_posts.id the job belongs to (checked on poll). */
  p: number;
  /** kie taskId of the hero (in-article image). */
  h: string;
  /** kie taskId of the cover ("" when its submit failed: falls back to hero). */
  c: string;
  /** 1 when product photos were sent as references. */
  r: 0 | 1;
  /** how many reference photos. */
  n: number;
  /** epoch ms of the FIRST submit (kept across a text-only re-submit). */
  t: number;
  /** 1 once re-submitted text-only (never re-submit twice). */
  x: 0 | 1;
};

export function encodeBlogJob(job: BlogJob): string {
  return Buffer.from(JSON.stringify(job), "utf8").toString("base64url");
}

export function decodeBlogJob(token: string | null | undefined): BlogJob | null {
  if (!token || typeof token !== "string" || token.length > 2000) return null;
  try {
    const j = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as Partial<BlogJob>;
    if (
      typeof j.p !== "number" ||
      typeof j.h !== "string" ||
      !j.h ||
      typeof j.c !== "string" ||
      typeof j.t !== "number"
    ) {
      return null;
    }
    return {
      p: j.p,
      h: j.h,
      c: j.c,
      r: j.r === 1 ? 1 : 0,
      n: typeof j.n === "number" ? j.n : 0,
      t: j.t,
      x: j.x === 1 ? 1 : 0,
    };
  } catch {
    return null;
  }
}
