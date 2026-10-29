/**
 * Pure error helpers for the Claude connector (tested in scripts/_mcp-server.test.mts).
 */
/** db/056 not run: the table is missing (PostgREST PGRST205 / Postgres 42P01). */
export function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (["PGRST205", "42P01"].includes(err.code ?? "")) return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("schema cache") || m.includes("could not find the table");
}

export const CHANGE_REQUESTS_MISSING =
  "Заявките още не са включени на сървъра: таблицата за тях липсва (миграция db/056 не е пусната в Supabase). Кажи на Anchor Media да я пусне. Заявката не е записана.";
