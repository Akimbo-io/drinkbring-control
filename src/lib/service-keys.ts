/**
 * The keys of every outside service, in one place. Nothing else in src/ reads
 * them (scripts/_repo-rules.test.mjs enforces it).
 *
 * Async on purpose: today a key comes from the server settings (Vercel,
 * .env.local). When DrinkBring can type in their own key in Настройки, it will
 * come from the database, and this file is the only one that changes.
 *
 * No caching: a changed key is used on the next call.
 */
const KEYS = {
  anthropic: { env: "ANTHROPIC_API_KEY", read: () => process.env.ANTHROPIC_API_KEY },
  openai: { env: "OPENAI_API_KEY", read: () => process.env.OPENAI_API_KEY },
  kie: { env: "KIE_API_KEY", read: () => process.env.KIE_API_KEY },
  serpapi: { env: "SERPAPI_API_KEY", read: () => process.env.SERPAPI_API_KEY },
  buffer: { env: "BUFFER_API_KEY", read: () => process.env.BUFFER_API_KEY },
  resend: { env: "RESEND_API_KEY", read: () => process.env.RESEND_API_KEY },
  gemini: { env: "GEMINI_API_KEY", read: () => process.env.GEMINI_API_KEY },
  brandfetch: { env: "BRANDFETCH_CLIENT_ID", read: () => process.env.BRANDFETCH_CLIENT_ID },
  cloudcart: { env: "CLOUDCART_API_KEY", read: () => process.env.CLOUDCART_API_KEY },
} as const;

export type Service = keyof typeof KEYS;

/** The key to use for a service, or null when none is set. */
export async function serviceKey(service: Service): Promise<string | null> {
  return KEYS[service].read()?.trim() || null;
}

/** Name of the server setting, only for messages to the technical person. */
export function serviceSettingName(service: Service): string {
  return KEYS[service].env;
}
