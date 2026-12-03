/**
 * Настройки → Връзки: what each outside service is, in plain Bulgarian. No keys
 * and no server code here, so the screen can import it. Checks: connections.ts.
 */
import type { Service } from "@/lib/service-keys";

export type ConnectionId = Service | "supabase";

/** ok = works; attention = works, but a person should do something; off = optional, no key. */
export type ConnectionStatus = "ok" | "attention" | "error" | "off";

export type ConnectionInfo = {
  id: ConnectionId;
  name: string;
  meta: string;
  icon: "bag" | "database" | "sparkles" | "image" | "search" | "share" | "zap" | "mail" | "chat" | "stamp";
  /** What stops working without it. */
  use: string;
  /** Without a key the service is simply off, nothing important breaks. */
  optional?: boolean;
  /** Where an owner gets a key of their own. Absent = not changed from this screen. */
  getKey?: { url: string; hint: string };
  /** The email service also needs a sender address from its own verified domain. */
  needsSender?: boolean;
};

export const CONNECTIONS: ConnectionInfo[] = [
  {
    id: "cloudcart",
    name: "CloudCart",
    meta: "drinkbring.com",
    icon: "bag",
    use: "Магазинът: продукти, цени, наличности и блог.",
    getKey: { url: "https://drinkbring.com/admin/settings/api_keys", hint: "Админ на магазина, Настройки, API ключове" },
  },
  {
    id: "supabase",
    name: "Supabase",
    meta: "базата данни",
    icon: "database",
    use: "Тук се пазят продуктите, цените и настройките на таблото.",
  },
  {
    id: "anthropic",
    name: "Claude",
    meta: "Anthropic",
    icon: "sparkles",
    use: "Пише описанията, статиите, постовете и дайджеста.",
    getKey: { url: "https://console.anthropic.com/settings/keys", hint: "Сметката трябва да има зареден кредит" },
  },
  {
    id: "kie",
    name: "kie.ai",
    meta: "снимки",
    icon: "image",
    use: "Прави снимките за продукти, статии и постове.",
    getKey: { url: "https://kie.ai/api-key", hint: "Сметката трябва да има зареден баланс" },
  },
  {
    id: "serpapi",
    name: "SerpAPI",
    meta: "търсене на снимки",
    icon: "search",
    use: "Намира снимка на бутилката, когато безплатното търсене не успее.",
    optional: true,
    getKey: { url: "https://serpapi.com/manage-api-key", hint: "Има безплатен план" },
  },
  {
    id: "buffer",
    name: "Buffer",
    meta: "Facebook, Instagram, TikTok",
    icon: "share",
    use: "Публикува постовете. Каналите се свързват в Buffer.",
    getKey: { url: "https://publish.buffer.com/settings/api", hint: "Ключът важи най-много една година" },
  },
  {
    id: "openai",
    name: "OpenAI",
    meta: "резерва",
    icon: "zap",
    use: "Резервни снимки и проверка на снимки. Без нея това го прави Claude.",
    optional: true,
    getKey: { url: "https://platform.openai.com/api-keys", hint: "Сметката трябва да има зареден кредит" },
  },
  {
    id: "resend",
    name: "Resend",
    meta: "имейли",
    icon: "mail",
    use: "Праща имейл при нова заявка. Без него заявките пак се виждат тук.",
    optional: true,
    needsSender: true,
    getKey: { url: "https://resend.com/api-keys", hint: "Домейнът на подателя трябва да е потвърден в Resend" },
  },
  {
    id: "gemini",
    name: "Gemini",
    meta: "Google",
    icon: "chat",
    use: "Превръща гласовите бележки в заявките в текст.",
    optional: true,
    getKey: { url: "https://aistudio.google.com/apikey", hint: "Има безплатен план" },
  },
  {
    id: "brandfetch",
    name: "Brandfetch",
    meta: "лога на марки",
    icon: "stamp",
    use: "По-добри лога за слайда „Марка“.",
    optional: true,
    getKey: { url: "https://developers.brandfetch.com/", hint: "Трябва „Client ID“" },
  },
];

/** One line of the card. Never holds a key; last4 and dates only reach owners. */
export type ConnectionView = {
  id: ConnectionId;
  status: ConnectionStatus;
  detail: string;
  /** Whose key is in use. null = not changed from this screen. */
  source: "own" | "broken" | "server" | "none" | null;
  last4?: string | null;
  changedAt?: string | null;
  sender?: string | null;
};
