import { NextRequest, NextResponse } from "next/server";
import { listLeads, setLeadStatus } from "@/lib/lead-store";
import { isLeadStatus } from "@/lib/lead-model";

// Owner only: protected by middleware (/api/leads).
export async function GET() {
  try {
    return NextResponse.json({ leads: await listLeads() });
  } catch (e) {
    console.error("leads list failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't load leads." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const id = typeof body.id === "string" ? body.id : "";
  if (!/^[0-9a-f-]{36}$/i.test(id) || !isLeadStatus(body.status)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    return (await setLeadStatus(id, body.status)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Lead not found." }, { status: 404 });
  } catch (e) {
    console.error("lead status failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't update the lead." }, { status: 500 });
  }
}
