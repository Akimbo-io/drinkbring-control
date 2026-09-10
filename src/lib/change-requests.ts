/**
 * Change requests ("Заявки"): the client's team asks for fixes, changes and
 * ideas from any screen; Anchor Media reviews before anything is built.
 *
 * Who may do what:
 *   - any active member: create a request, comment on it
 *   - the Anchor team (ANCHOR_TEAM_EMAILS, comma-separated; defaults to
 *     Valentin's address): accept / reject / start / finish, write the
 *     decision the requester sees
 *
 * Pure helpers (validation, transitions, role check) are exported and tested
 * in scripts/_change-requests.test.mts; I/O is at the bottom.
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { anchorEmails, canTransition, isAnchorEmail, KIND_LABEL, STATUS_LABEL, type ChangeRequest, type NewRequestInput, type RequestComment, type RequestStatus } from "@/lib/change-requests-shared";

export * from "@/lib/change-requests-shared";

/* ------------------------------------------------------------------ I/O */

export type Requester = { userId: string; email: string | null; name: string | null; isAnchor: boolean };

/** The logged-in member as a requester, with the Anchor flag. Null when not logged in. */
export async function getRequester(): Promise<Requester | null> {
  try {
    const sb = await getSupabaseServerClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return null;
    const { data } = await sb.from("profiles").select("display_name, active").eq("user_id", user.id).maybeSingle();
    const p = data as { display_name: string | null; active: boolean | null } | null;
    if (p && p.active === false) return null;
    const email = user.email ?? null;
    return { userId: user.id, email, name: p?.display_name ?? email, isAnchor: isAnchorEmail(email) };
  } catch {
    return null;
  }
}

export async function listRequests(opts: { status?: RequestStatus | "open"; limit?: number } = {}): Promise<ChangeRequest[]> {
  try {
    const sb = await getSupabaseServerClient();
    let q = sb.from("change_requests").select("*").order("created_at", { ascending: false }).limit(opts.limit ?? 100);
    if (opts.status === "open") q = q.in("status", ["new", "accepted", "in_progress"]);
    else if (opts.status) q = q.eq("status", opts.status);
    const { data } = await q;
    return (data ?? []) as ChangeRequest[];
  } catch {
    return [];
  }
}

export async function getRequest(id: number): Promise<{ request: ChangeRequest; comments: RequestComment[] } | null> {
  try {
    const sb = await getSupabaseServerClient();
    const { data } = await sb.from("change_requests").select("*").eq("id", id).maybeSingle();
    if (!data) return null;
    const { data: comments } = await sb
      .from("change_request_comments")
      .select("id, request_id, author_name, author_email, is_anchor, body, created_at")
      .eq("request_id", id)
      .order("created_at", { ascending: true });
    return { request: data as ChangeRequest, comments: (comments ?? []) as RequestComment[] };
  } catch {
    return null;
  }
}

/** Open requests waiting on Anchor: the sidebar badge. */
export async function countNewRequests(): Promise<number> {
  try {
    const sb = await getSupabaseServerClient();
    const { count } = await sb.from("change_requests").select("id", { count: "exact", head: true }).eq("status", "new");
    return count ?? 0;
  } catch {
    return 0;
  }
}

export async function createRequest(input: NewRequestInput, by: Requester): Promise<ChangeRequest> {
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  const { data, error } = await sb
    .from("change_requests")
    .insert({ ...input, author_user_id: by.userId, author_name: by.name, author_email: by.email } as never)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "insert failed");
  return data as ChangeRequest;
}

export async function setRequestStatus(id: number, to: RequestStatus, note: string | null, by: Requester): Promise<ChangeRequest> {
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  const { data: cur } = await sb.from("change_requests").select("status").eq("id", id).maybeSingle();
  if (!cur) throw new Error("not found");
  const from = (cur as { status: RequestStatus }).status;
  if (!canTransition(from, to)) throw new Error(`от „${STATUS_LABEL[from]}" не може да стане „${STATUS_LABEL[to]}"`);
  const patch: Record<string, unknown> = { status: to, decided_by_email: by.email, decided_at: new Date().toISOString() };
  if (note != null) patch.decision_note = note;
  if (to === "done") patch.done_at = new Date().toISOString();
  const { data, error } = await sb.from("change_requests").update(patch as never).eq("id", id).select("*").single();
  if (error || !data) throw new Error(error?.message ?? "update failed");
  return data as ChangeRequest;
}

export async function addComment(requestId: number, body: string, by: Requester): Promise<RequestComment> {
  const sb = getSupabaseAdminClient();
  if (!sb) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  const { data, error } = await sb
    .from("change_request_comments")
    .insert({ request_id: requestId, author_user_id: by.userId, author_name: by.name, author_email: by.email, is_anchor: by.isAnchor, body } as never)
    .select("id, request_id, author_name, author_email, is_anchor, body, created_at")
    .single();
  if (error || !data) throw new Error(error?.message ?? "insert failed");
  return data as RequestComment;
}

/**
 * Best-effort email to the Anchor team on a new request (Resend REST, no SDK).
 * Silent when RESEND_API_KEY / REQUESTS_FROM are not set: the request is in
 * the panel and in the Дневник regardless.
 */
export async function notifyAnchor(req: ChangeRequest, appUrl: string | undefined): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.REQUESTS_FROM ?? process.env.DIGEST_FROM;
  if (!key || !from) return;
  const to = anchorEmails();
  const link = `${(appUrl ?? "https://drinkbring-dashboard.vercel.app").replace(/\/$/, "")}/requests/${req.id}`;
  const html = `<p><b>${KIND_LABEL[req.kind]}</b> от ${req.author_name ?? req.author_email ?? "член на екипа"}${req.page_path ? ` на страница <code>${req.page_path}</code>` : ""}:</p>
<h3>${escapeHtml(req.title)}</h3><p>${escapeHtml(req.body).replace(/\n/g, "<br>")}</p>
${req.screenshot_url ? `<p><a href="${req.screenshot_url}">Снимка на екрана</a></p>` : ""}
<p><a href="${link}">Отвори заявката</a></p>`;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject: `[DrinkBring] ${KIND_LABEL[req.kind]}: ${req.title}`, html }),
    });
  } catch (e) {
    console.error("requests: notify failed:", (e as Error).message);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}
