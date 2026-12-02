/**
 * Turn a raw image-generation error (kie.ai / OpenAI / storage, in English) into
 * a short plain-Bulgarian message the screen can show as-is. The UI shows any
 * message that contains Cyrillic verbatim, so this is how an image failure
 * explains itself to the team instead of only living in the server log.
 *
 * The raw technical reason is kept at the end in brackets, so whoever reads a
 * screenshot or the cron_runs row can still tell kie's "queue busy" from
 * "out of credit". Pure, no I/O.
 */
export function imageErrorBg(raw: string | null | undefined): string {
  const msg = (raw ?? "").trim();
  if (/[А-Яа-я]/.test(msg)) return msg; // already Bulgarian
  const tech = msg ? ` [${msg.slice(0, 200)}]` : "";
  const m = msg.toLowerCase();

  let human: string;
  if (m.includes("kie_api_key not configured")) {
    human = "Генерирането на снимки през kie.ai не е настроено (липсва ключ). Свържи се с човека, който поддържа таблото.";
  } else if (m.includes("openai_api_key not configured")) {
    human = "OpenAI не е настроен (липсва ключ). Свържи се с човека, който поддържа таблото.";
  } else if (m.includes("timed out")) {
    human = "kie.ai не върна снимката навреме, вероятно е натоварен. Пробвай пак след няколко минути.";
  } else if (/credit|insufficient|balance|quota|\b402\b/.test(m)) {
    human = m.includes("openai") || m.includes("gpt-image")
      ? "OpenAI няма кредит. Снимката не стана."
      : "kie.ai няма кредит. Някой трябва да зареди сметката в kie.ai.";
  } else if (/fetch/.test(m)) {
    human = "kie.ai не успя да отвори снимката на продукта, която му дадохме. Пробвай с друг продукт или друга снимка.";
  } else if (/busy|queue|rate.?limit|too many|\b429\b/.test(m)) {
    human = "kie.ai е претоварен в момента. Пробвай пак след няколко минути.";
  } else if (m.startsWith("kie")) {
    human = "kie.ai не успя да направи снимката. Пробвай пак след малко.";
  } else if (m.includes("storage")) {
    human = "Снимката стана, но не успях да я запиша. Пробвай пак.";
  } else {
    human = "Снимката не се получи. Пробвай пак след малко.";
  }
  return human + tech;
}
