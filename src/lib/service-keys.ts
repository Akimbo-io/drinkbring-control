/**
 * The keys of every outside service, in one place. Nothing else in src/ reads
 * them (scripts/_repo-rules.test.mjs enforces it).
 *
 * Order: the owner's own key (Настройки → Връзки, own-keys.ts), then the key in
 * the server settings (Vercel, .env.local), then none. If the database cannot be
 * read, or an own key cannot be opened, the server key is used.
 */
import { ownKey } from "@/lib/own-keys";

const KEYS = {
  cloudcart: { env: "CLOUDCART_API_KEY", read: () => process.env.CLOUDCART_API_KEY },
  anthropic: { env: "ANTHROPIC_API_KEY", read: () => process.env.ANTHROPIC_API_KEY },
  kie: { env: "KIE_API_KEY", read: () => process.env.KIE_API_KEY },
  openai: { env: "OPENAI_API_KEY", read: () => process.env.OPENAI_API_KEY },
  serpapi: { env: "SERPAPI_API_KEY", read: () => process.env.SERPAPI_API_KEY },
  buffer: { env: "BUFFER_API_KEY", read: () => process.env.BUFFER_API_KEY },
  resend: { env: "RESEND_API_KEY", read: () => process.env.RESEND_API_KEY },
  gemini: { env: "GEMINI_API_KEY", read: () => process.env.GEMINI_API_KEY },
  brandfetch: { env: "BRANDFETCH_CLIENT_ID", read: () => process.env.BRANDFETCH_CLIENT_ID },
} as const;

export type Service = keyof typeof KEYS;
export const SERVICES = Object.keys(KEYS) as Service[];

export function isService(x: unknown): x is Service {
  return typeof x === "string" && Object.hasOwn(KEYS, x);
}

/** The key to use for a service, or null when none is set. Server side only. */
export async function serviceKey(service: Service): Promise<string | null> {
  return (await ownKey(service))?.key || KEYS[service].read()?.trim() || null;
}

/** Whose key is in use. "broken" = an own key is saved but cannot be opened. */
export async function keySource(service: Service): Promise<"own" | "broken" | "server" | "none"> {
  const own = await ownKey(service);
  if (own?.key) return "own";
  if (own) return "broken";
  return KEYS[service].read()?.trim() ? "server" : "none";
}

/** Name of the server setting, only for messages to the technical person. */
export function serviceSettingName(service: Service): string {
  return KEYS[service].env;
}
