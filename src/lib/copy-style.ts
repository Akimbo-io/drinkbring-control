/**
 * Shared client-facing copy style, from the client brief (2026-07-13).
 *
 * ONE source of truth for the voice + bans, imported by every AI generator that
 * writes text a customer reads (blog articles, social captions, product
 * descriptions) so the tone can't drift between surfaces. This is the
 * instruction side; the deterministic enforcement lives in `sanitize.ts`
 * (`sanitizeCopy` strips emoji + em dashes no matter what the model does).
 *
 * The brief, in short:
 *   - world-class sommelier voice for spirits; rich, professional descriptive
 *     language for wine (white / rosé / red) with real emotional pull,
 *   - NO conversational / colloquial register,
 *   - the word „работи“ and the phrase „отношение към детайла“ are banned,
 *   - no emoji or icons, no em dashes.
 */

/** The tone. Reused verbatim by the blog + product-description prompts. */
export const SOMMELIER_VOICE_BG =
  "Пиши като професионален сомелиер от световна класа. За спиртните напитки " +
  "(уиски, водка, ром, текила, джин, коняк, бренди) използвай вещ, авторитетен " +
  "дегустаторски език. За вината (бяло, розе, червено) използвай богат, " +
  "професионален описателен език с ясно емоционално въздействие върху читателя. " +
  "Без разговорен и битов тон, без клишета, без рекламен патос.";

/** The hard copy bans. Appended to every generator prompt. */
export const COPY_BANS_BG =
  "Избягвай категорично думата „работи“ (в смисъл „пасва“, „става“) и израза " +
  "„отношение към детайла“, както и подобни битови клишета. Без емоджи и иконки " +
  "в текста. Без дълго тире (—); свързвай изреченията със запетая или скоби.";

/**
 * Instruction for the orange key-term emphasis Frina asked for. The blog
 * renderer styles every `<strong>` in the brand orange, so the model just has
 * to bold the RIGHT words (a few per section), not colour anything itself.
 */
export const EMPHASIS_RULE_BG =
  "Открои ключовите термини (сорт, регион, дегустаторски ноти, вид напитка, " +
  "основната ключова дума) като ги обгради в <strong>. Те се оцветяват " +
  "автоматично в марковото оранжево. Болдвай само по 1–2 думи на място, никога " +
  "цели изречения.";
