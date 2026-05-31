/**
 * Export markets + B2B leads loader.
 */
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type ExportMarket = {
  id: string;
  name: string;
  flag_emoji: string | null;
  notes: string | null;
  active: boolean;
};

export type LeadStage =
  | "new"
  | "qualifying"
  | "sample_sent"
  | "negotiation"
  | "won"
  | "lost";

export type ExportLead = {
  id: number;
  market_id: string | null;
  company: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  stage: LeadStage;
  value_eur: number | null;
  notes: string | null;
  next_action: string | null;
  next_action_at: string | null;
};

async function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  try {
    return await getSupabaseServerClient();
  } catch {
    return null;
  }
}

export async function getExportMarkets(): Promise<ExportMarket[]> {
  const sb = await client();
  if (!sb) return [];
  const { data, error } = await sb
    .from("export_markets")
    .select("id, name, flag_emoji, notes, active")
    .order("name", { ascending: true });
  if (error) return [];
  return (data ?? []) as ExportMarket[];
}

export async function getExportLeads(limit = 50): Promise<ExportLead[]> {
  // Service-role: export_leads holds PII and is no longer anon-readable (db/021).
  const sb = getSupabaseAdminClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("export_leads")
    .select(
      "id, market_id, company, contact_name, email, phone, stage, value_eur, notes, next_action, next_action_at",
    )
    .order("next_action_at", { ascending: true, nullsFirst: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as ExportLead[];
}
