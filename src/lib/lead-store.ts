/** Leads in Supabase. Server only. recordLead never throws: a lead-store problem must not block a visitor's email. */
import { getSupabaseAdmin } from "@/lib/supabase";
import { normalizeLeadInput, mergeLead, type LeadRow, type LeadStatus } from "@/lib/lead-model";

export interface LeadRecord extends LeadRow { id: string; updated_at: string; reminded_at: string | null }

const COLS = "id,email,name,phone,company,website,status,events,created_at,updated_at,last_activity_at,reminded_at";

export async function recordLead(raw: unknown): Promise<boolean> {
  const v = normalizeLeadInput(raw);
  if (!v.ok) {
    console.error("recordLead: invalid lead:", v.error);
    return false;
  }
  try {
    const sb = getSupabaseAdmin();
    const { data: existing, error: readError } = await sb.from("leads").select(COLS).eq("email", v.lead.email).maybeSingle();
    if (readError) throw new Error(readError.message);
    const row = mergeLead((existing as LeadRow | null) || null, v.lead, new Date().toISOString());
    const { error } = await sb.from("leads").upsert({ ...row, updated_at: row.last_activity_at }, { onConflict: "email" });
    if (error) throw new Error(error.message);
    return true;
  } catch (e) {
    console.error("recordLead failed:", e instanceof Error ? e.message : e);
    return false;
  }
}

export async function listLeads(): Promise<LeadRecord[]> {
  const { data, error } = await getSupabaseAdmin().from("leads").select(COLS).order("last_activity_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data || []) as LeadRecord[];
}

export async function setLeadStatus(id: string, status: LeadStatus): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("leads").update({ status, updated_at: new Date().toISOString() }).eq("id", id).select("id");
  if (error) throw new Error(error.message);
  return !!data?.length;
}

export async function newLeads(): Promise<LeadRecord[]> {
  const { data, error } = await getSupabaseAdmin().from("leads").select(COLS).eq("status", "new").order("created_at", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  return (data || []) as LeadRecord[];
}

export async function markReminded(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await getSupabaseAdmin().from("leads").update({ reminded_at: new Date().toISOString() }).in("id", ids);
  if (error) console.error("markReminded failed:", error.message);
}
