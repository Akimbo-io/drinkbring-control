/**
 * Mail messages loader (Plamen's inbox triage).
 */
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type MailCategory =
  | "order"
  | "supplier"
  | "complaint"
  | "inquiry"
  | "marketing"
  | "other";
export type MailStatus = "unread" | "read" | "replied" | "archived";

export type MailMessage = {
  id: number;
  external_id: string | null;
  from_email: string;
  from_name: string | null;
  subject: string | null;
  preview: string | null;
  category: MailCategory;
  status: MailStatus;
  importance: number;
  received_at: string;
  ai_summary: string | null;
  ai_action: string | null;
};

export async function getMailMessages(limit = 30): Promise<MailMessage[]> {
  const sb = getSupabaseAdminClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("mail_messages")
    .select(
      "id, external_id, from_email, from_name, subject, preview, category, status, importance, received_at, ai_summary, ai_action",
    )
    .order("importance", { ascending: false })
    .order("received_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as MailMessage[];
}

export type MailStats = {
  urgent: number;        // complaints or importance >= 1
  draftsReady: number;   // has an ai_action draft
  archived: number;      // status = archived
  total: number;
};

export async function getMailStats(): Promise<MailStats> {
  const sb = getSupabaseAdminClient();
  if (!sb) return { urgent: 0, draftsReady: 0, archived: 0, total: 0 };
  // Five quick head:true count queries — each one trip, no rows transferred.
  const [total, urgentComplaint, urgentImportance, draftsReady, archived] =
    await Promise.all([
      sb.from("mail_messages").select("*", { count: "exact", head: true }),
      sb
        .from("mail_messages")
        .select("*", { count: "exact", head: true })
        .eq("category", "complaint"),
      sb
        .from("mail_messages")
        .select("*", { count: "exact", head: true })
        .gte("importance", 1)
        .neq("category", "complaint"),
      sb
        .from("mail_messages")
        .select("*", { count: "exact", head: true })
        .not("ai_action", "is", null),
      sb
        .from("mail_messages")
        .select("*", { count: "exact", head: true })
        .eq("status", "archived"),
    ]);
  return {
    urgent: (urgentComplaint.count ?? 0) + (urgentImportance.count ?? 0),
    draftsReady: draftsReady.count ?? 0,
    archived: archived.count ?? 0,
    total: total.count ?? 0,
  };
}
