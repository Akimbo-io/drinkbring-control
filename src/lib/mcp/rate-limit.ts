/**
 * Light per-link rate limit for the Claude connector. In memory, per server
 * instance (Vercel may run a few), so it is a brake on a runaway loop, not an
 * exact quota. The real spend guard stays the credits balance: every paid tool
 * goes through the same canAfford() gate as the dashboard.
 */
export type RateDecision = { ok: true } | { ok: false; retryAfterSec: number };

export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now: number = Date.now()): RateDecision {
    const from = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000)) };
    }
    list.push(now);
    this.hits.set(key, list);
    // Keep the map small: drop idle keys now and then.
    if (this.hits.size > 500) {
      for (const [k, v] of this.hits) if (!v.some((t) => t > from)) this.hits.delete(k);
    }
    return { ok: true };
  }
}

/** 120 MCP requests per minute per link (a tools/list plus a few calls is about 5). */
export const mcpLimiter = new SlidingWindowLimiter(120, 60_000);
