import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { secretMatches } from "@/lib/inbound-secret";
import { readSchedule, aiShouldAnswer } from "@/lib/voice-schedule";
import { inboundReply } from "@/lib/vapi";

const BUDGET_MS = 2500;

// POST /api/vapi/inbound?c=<slug>&a=<assistantId> — Vapi asks who should answer a scheduled number.
// Always replies in time; any failure on our side lets the AI answer (fail open).
export async function POST(request: NextRequest) {
  const key = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD || "";
  if (!secretMatches(request.headers.get("x-jontri-secret"), key)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const slug = request.nextUrl.searchParams.get("c") || "";
  const assistantId = request.nextUrl.searchParams.get("a") || "";
  const body = await request.json().catch(() => null);
  if (body?.message?.type !== "assistant-request") return NextResponse.json({});
  if (!assistantId) return NextResponse.json({ error: "No assistant configured" }, { status: 400 });

  const decide = async () => {
    const { data, error } = await getSupabaseAdmin().from("client_configs").select("config").eq("slug", slug).maybeSingle();
    if (error || !data) throw new Error(error?.message || "client not found");
    const voice = ((data.config || {}) as Record<string, unknown>)["voice-agent"] as Record<string, unknown> | undefined;
    const schedule = readSchedule(voice?.schedule);
    if (!schedule) return inboundReply(true, assistantId, "");
    return inboundReply(aiShouldAnswer(schedule, Date.now()), assistantId, schedule.offHoursNumber);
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
