/**
 * Change requests: the browser-safe half (types, labels, status moves,
 * validation, who counts as Anchor). No Supabase, no env reads at import
 * time, so client components and tests can import it. The server half
 * (queries and writes) lives in change-requests.ts and re-exports this.
 */
export type RequestKind = "bug" | "change" | "idea";
export type RequestStatus = "new" | "accepted" | "in_progress" | "done" | "rejected";
export type RequestPriority = "normal" | "high";

export const KIND_LABEL: Record<RequestKind, string> = { bug: "Грешка", change: "Промяна", idea: "Идея" };
export const STATUS_LABEL: Record<RequestStatus, string> = {
  new: "Нова", accepted: "Приета", in_progress: "В работа", done: "Готова", rejected: "Отказана",
};
export const STATUS_TONE: Record<RequestStatus, "neutral" | "brass" | "success" | "warning" | "danger" | "info"> = {
  new: "warning", accepted: "info", in_progress: "brass", done: "success", rejected: "neutral",
};

export type ChangeRequest = {
  id: number;
  kind: RequestKind;
  status: RequestStatus;
  title: string;
  body: string;
  page_path: string | null;
  page_title: string | null;
  screenshot_url: string | null;
  voice_url: string | null;
  voice_transcript: string | null;
  priority: RequestPriority;
  author_user_id: string | null;
  author_name: string | null;
  author_email: string | null;
  decision_note: string | null;
  decided_by_email: string | null;
  decided_at: string | null;
  done_at: string | null;
  created_at: string;
  updated_at: string;
};

export type RequestComment = {
  id: number;
  request_id: number;
  author_name: string | null;
  author_email: string | null;
  is_anchor: boolean;
  body: string;
  voice_url: string | null;
  voice_transcript: string | null;
  created_at: string;
};

/* ----------------------------------------------------------------- pure */

const DEFAULT_ANCHOR = ["valentin@anchormedia.io"];

export function anchorEmails(env: string | undefined = process.env.ANCHOR_TEAM_EMAILS): string[] {
  const list = (env ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : DEFAULT_ANCHOR;
}

export function isAnchorEmail(email: string | null | undefined, env?: string): boolean {
  if (!email) return false;
  return anchorEmails(env).includes(email.trim().toLowerCase());
}

const TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  new: ["accepted", "rejected"],
  accepted: ["in_progress", "done", "rejected"],
  in_progress: ["done", "rejected", "accepted"],
  done: ["accepted"],          // reopen
  rejected: ["accepted"],      // reconsider
};

export function canTransition(from: RequestStatus, to: RequestStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export type NewRequestInput = {
  kind: RequestKind;
  title: string;
  body: string;
  page_path: string | null;
  page_title: string | null;
  screenshot_url: string | null;
  voice_url: string | null;
  priority: RequestPriority;
};

/** An https URL from our own upload path, or null. */
export function cleanMediaUrl(v: unknown): string | null {
  return typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 1000) : null;
}

/** Validate and normalise a request body from the form. Returns Bulgarian errors. */
export function validateNewRequest(raw: unknown): { ok: true; value: NewRequestInput } | { ok: false; error: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const kind = String(b.kind ?? "change");
  if (!["bug", "change", "idea"].includes(kind)) return { ok: false, error: "избери вид: грешка, промяна или идея" };
  const title = String(b.title ?? "").replace(/\s+/g, " ").trim();
  if (title.length < 4) return { ok: false, error: "напиши кратко заглавие (поне 4 знака)" };
  if (title.length > 140) return { ok: false, error: "заглавието е твърде дълго (до 140 знака)" };
  const voice = cleanMediaUrl(b.voice_url);
  const body = String(b.body ?? "").trim();
  // a voice note may stand in for the written description
  if (body.length < 10 && !voice) return { ok: false, error: "опиши какво искаш да се промени (поне 10 знака) или запиши гласово" };
  if (body.length > 4000) return { ok: false, error: "описанието е твърде дълго (до 4000 знака)" };
  const pagePath = typeof b.page_path === "string" && b.page_path.startsWith("/") ? b.page_path.slice(0, 300) : null;
  const pageTitle = typeof b.page_title === "string" ? b.page_title.trim().slice(0, 200) || null : null;
  const shot = cleanMediaUrl(b.screenshot_url);
  const priority: RequestPriority = b.priority === "high" ? "high" : "normal";
  return { ok: true, value: { kind: kind as RequestKind, title, body: body || "(гласова бележка)", page_path: pagePath, page_title: pageTitle, screenshot_url: shot, voice_url: voice, priority } };
}
