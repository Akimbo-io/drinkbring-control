/**
 * Per-integration health for /settings.
 *
 * Each entry says what's REQUIRED, what's PRESENT, and whether a live ping
 * succeeded (where applicable). The /settings page now reads this instead of
 * the old hardcoded status strings.
 *
 * Adding a new integration: add an entry to STATIC and (optionally) a probe
 * branch to checkIntegration().
 */
import { ping as ccPing, getRateLimitInfo } from "@/lib/cloudcart";

export type IntegrationStatus = "connected" | "configured" | "missing" | "error";

export type IntegrationCheck = {
  key: string;
  status: IntegrationStatus;
  /** Short status-line shown under the badge. */
  detail: string;
};

const STATIC: { key: string; envVars: string[] }[] = [
  { key: "supabase",  envVars: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"] },
  { key: "cloudcart", envVars: ["CLOUDCART_API_BASE", "CLOUDCART_API_KEY"] },
  { key: "anthropic", envVars: ["ANTHROPIC_API_KEY"] },
  { key: "openai",    envVars: ["OPENAI_API_KEY"] },
  { key: "gmail",     envVars: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"] },
  // Publishing goes through Buffer (one key for FB/IG/TikTok/YouTube) — the
  // old per-platform Meta/TikTok app entries are gone on purpose.
  { key: "buffer",    envVars: ["BUFFER_API_KEY"] },
];

function envPresent(varName: string): boolean {
  const v = process.env[varName];
  return typeof v === "string" && v.trim().length > 0;
}

async function checkIntegration(key: string): Promise<IntegrationCheck> {
  const entry = STATIC.find((s) => s.key === key);
  if (!entry) return { key, status: "missing", detail: "не е дефиниран" };

  const missing = entry.envVars.filter((v) => !envPresent(v));
  if (missing.length > 0) {
    return {
      key,
      status: "missing",
      detail: `липсват: ${missing.join(", ")}`,
    };
  }

  switch (key) {
    case "cloudcart": {
      const r = await ccPing();
      if (!r.ok) return { key, status: "error", detail: r.error ?? "ping fail" };
      const rl = getRateLimitInfo();
      const parts: string[] = [];
      if (r.total != null) parts.push(`${r.total.toLocaleString("bg-BG")} продукта`);
      if (rl) parts.push(`лимит ${rl.limit}/мин${rl.limit < 800 ? " (може до 800)" : ""}`);
      return {
        key,
        status: "connected",
        detail: parts.join(" · ") || "API отговаря",
      };
    }
    case "buffer": {
      // Live probe: list the connected channels so /settings shows exactly
      // which platforms can receive posts.
      try {
        const { listChannels } = await import("@/lib/buffer");
        const channels = await listChannels();
        if (channels.length === 0) {
          return { key, status: "configured", detail: "ключ ОК, но няма свързани канали в Buffer" };
        }
        const services = [...new Set(channels.map((c) => c.service))].join(", ");
        return { key, status: "connected", detail: `канали: ${services}` };
      } catch (e) {
        return { key, status: "error", detail: (e as Error).message.slice(0, 120) };
      }
    }
    case "supabase":
    case "anthropic":
    case "openai":
      // Key presence is enough — we use these every page load; if they were
      // wrong the page wouldn't render.
      return { key, status: "connected", detail: "ключ в .env" };
    default:
      return { key, status: "configured", detail: "ключове заредени, но не свързан" };
  }
}

/** Run all checks in parallel. CloudCart is the only one that does network I/O. */
export async function getIntegrationStatuses(): Promise<Map<string, IntegrationCheck>> {
  const results = await Promise.all(STATIC.map((s) => checkIntegration(s.key)));
  return new Map(results.map((r) => [r.key, r]));
}
