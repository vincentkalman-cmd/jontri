import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { secretMatches } from "@/lib/inbound-secret";
import { decideInbound } from "@/lib/voice-schedule";
import { inboundReply } from "@/lib/vapi";

const BUDGET_MS = 2500;

// POST /api/vapi/inbound?c=<slug>&a=<assistantId> — Vapi asks who should answer a scheduled number.
// Always replies in time; any failure on our side lets the AI answer (fail open).
export async function POST(request: NextRequest) {
  const slug = request.nextUrl.searchParams.get("c") || "";
  const assistantId = request.nextUrl.searchParams.get("a") || "";
  const key = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD || "";

  // Unverified (e.g. the session secret was rotated): never drop the call and never read the database —
  // just let the assistant named in the URL answer. That reveals nothing the caller didn't already send.
  if (!secretMatches(request.headers.get("x-jontri-secret"), key)) {
    console.warn(`vapi inbound: unverified request for ${slug}; answering with the AI`);
    return assistantId ? NextResponse.json({ assistantId }) : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (body?.message?.type !== "assistant-request") return NextResponse.json({});
  if (!assistantId) return NextResponse.json({ error: "No assistant configured" }, { status: 400 });

  const decide = async () => {
    const { data, error } = await getSupabaseAdmin().from("client_configs").select("config").eq("slug", slug).maybeSingle();
    if (error || !data) throw new Error(error?.message || "client not found");
    const voice = (((data.config || {}) as Record<string, unknown>)["voice-agent"] || {}) as Record<string, unknown>;
    const d = decideInbound(voice, assistantId, Date.now());
    return inboundReply(!d.transferTo, d.assistantId, d.transferTo);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("budget exceeded")), BUDGET_MS);
  });

  try {
    return NextResponse.json(await Promise.race([decide(), timeout]));
  } catch (e) {
    console.error(`vapi inbound fail-open for ${slug}:`, e instanceof Error ? e.message : e);
    return NextResponse.json(inboundReply(true, assistantId, ""));
  } finally {
    clearTimeout(timer);
  }
}
