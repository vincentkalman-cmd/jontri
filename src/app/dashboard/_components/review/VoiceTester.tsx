"use client";

import { useRef, useState } from "react";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY;
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer";

type VapiLike = { start: (id: string) => Promise<unknown>; stop: () => void; on: (e: string, cb: (x?: unknown) => void) => void };

/** Browser call to a client's AI receptionist (same Vapi web SDK as the homepage demo). */
export function VoiceTester({ assistantId }: { assistantId: string }) {
  const vapi = useRef<VapiLike | null>(null);
  const [state, setState] = useState<"idle" | "connecting" | "live" | "error">("idle");

  if (!PUBLIC_KEY) return <p className="text-sm text-text-muted">Browser testing needs NEXT_PUBLIC_VAPI_PUBLIC_KEY. Test by phone after a number is set up.</p>;

  async function toggle() {
    if (state === "live" || state === "connecting") {
      vapi.current?.stop();
      setState("idle");
      return;
    }
    setState("connecting");
    try {
      if (!vapi.current) {
        const { default: Vapi } = await import("@vapi-ai/web");
        const v = new Vapi(PUBLIC_KEY!) as unknown as VapiLike;
        v.on("call-start", () => setState("live"));
        v.on("call-end", () => setState("idle"));
        v.on("error", () => setState("error"));
        vapi.current = v;
      }
      await vapi.current.start(assistantId);
    } catch {
      setState("error");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={toggle} className={`${btn} ${state === "live" ? "bg-red-500/15 text-red-300 hover:bg-red-500/25" : "bg-accent text-accent-ink hover:bg-accent-light"}`}>
        {state === "live" ? "End call" : state === "connecting" ? "Connecting…" : "Talk to it"}
      </button>
      <span className="text-sm text-text-muted" role="status">
        {state === "live" ? "Live: speak now" : state === "error" ? "Couldn't connect. Check the mic permission." : "Uses your microphone"}
      </span>
    </div>
  );
}
