"use client";

import { useMemo, useState } from "react";
import {
  DAYS, DAY_LABELS, US_TIMEZONES, defaultSchedule, loopsToBusinessLine,
  type VoiceSchedule, type ScheduleMode, type WeekHours, type Day,
} from "@/lib/voice-schedule";

const PRESETS: { id: ScheduleMode; title: string; sub: string }[] = [
  { id: "always", title: "AI answers 24/7", sub: "Every call to your AI number is answered by the AI." },
  { id: "closed", title: "AI answers when you're closed", sub: "During business hours calls ring your off-hours number; the AI covers nights and weekends." },
  { id: "custom", title: "Custom hours", sub: "Pick exactly when the AI answers each day." },
];
const field = "bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";
const btn = "min-h-10 px-4 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";

/** Who made a change, as the current viewer should read it. */
function who(by: "owner" | "client", viewer: "owner" | "client") {
  if (by === viewer) return "You";
  return viewer === "owner" ? "Client" : "Jontri";
}

export function ScheduleEditor({
  initial,
  fallbackNumber,
  businessPhone,
  saveUrl,
  viewer,
}: {
  initial: VoiceSchedule | null;
  fallbackNumber: string;
  businessPhone: string;
  saveUrl: string;
  viewer: "owner" | "client";
}) {
  const [s, setS] = useState<VoiceSchedule>(() => initial || defaultSchedule(Intl.DateTimeFormat().resolvedOptions().timeZone, fallbackNumber));
  const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const zones = useMemo(
    () => (US_TIMEZONES.some((z) => z.id === s.timezone) ? US_TIMEZONES : [{ id: s.timezone, label: s.timezone }, ...US_TIMEZONES]),
    [s.timezone],
  );
  const hoursKey: "businessHours" | "aiHours" | null = s.mode === "closed" ? "businessHours" : s.mode === "custom" ? "aiHours" : null;
  const loops = s.mode !== "always" && loopsToBusinessLine(s.offHoursNumber, businessPhone);

  function setDay(key: "businessHours" | "aiHours", day: Day, patch: Partial<WeekHours[Day]>) {
    setS((prev) => ({ ...prev, [key]: { ...prev[key], [day]: { ...prev[key][day], ...patch } } }));
  }

  async function save() {
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(saveUrl, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
      const data = await res.json().catch(() => ({}));
      if (data.schedule) setS(data.schedule);
      setStatus(res.ok ? { kind: "ok", text: "Saved. Calls follow this schedule from now on." } : { kind: "err", text: data.error || "Couldn't save. Try again." });
    } catch {
      setStatus({ kind: "err", text: "Network error. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="text-sm font-semibold text-text-primary mb-2">When should the AI answer?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => (
            <label
              key={p.id}
              className={`block rounded-lg border p-3 cursor-pointer transition-colors hover:border-accent/60 active:opacity-90 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                s.mode === p.id ? "border-accent bg-accent/10" : "border-border"
              }`}
            >
              <input type="radio" name={`ai-mode-${viewer}`} value={p.id} checked={s.mode === p.id} onChange={() => setS({ ...s, mode: p.id })} className="sr-only" />
              <span className="block text-sm font-semibold text-text-primary">{p.title}</span>
              <span className="block text-xs text-text-secondary mt-1">{p.sub}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {hoursKey && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-text-primary">{hoursKey === "businessHours" ? "Your business hours" : "Hours the AI answers"}</p>
          {DAYS.map((day) => {
            const h = s[hoursKey][day];
            return (
              <div key={day} className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2 text-sm">
                <label className="flex items-center gap-2 sm:w-32 cursor-pointer text-text-secondary hover:text-text-primary">
                  <input
                    type="checkbox"
                    checked={h.open}
                    onChange={(e) => setDay(hoursKey, day, { open: e.target.checked })}
                    className="h-4 w-4 accent-[var(--color-accent)] cursor-pointer"
                  />
                  {DAY_LABELS[day]}
                </label>
                {h.open ? (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:flex sm:flex-wrap">
                    <input type="time" aria-label={`${DAY_LABELS[day]} start`} value={h.start} onChange={(e) => setDay(hoursKey, day, { start: e.target.value })} className={`${field} min-w-0 w-full sm:w-auto`} />
                    <span className="text-text-muted">to</span>
                    <input type="time" aria-label={`${DAY_LABELS[day]} end`} value={h.end} onChange={(e) => setDay(hoursKey, day, { end: e.target.value })} className={`${field} min-w-0 w-full sm:w-auto`} />
                    {h.end < h.start && <span className="col-span-3 text-xs text-text-muted">(ends next day)</span>}
                  </div>
                ) : (
                  <span className="text-text-muted">{hoursKey === "businessHours" ? "Closed: AI answers all day" : "AI off"}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor={`sched-tz-${viewer}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">
            Time zone
          </label>
          <select id={`sched-tz-${viewer}`} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} className={`${field} cursor-pointer`}>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.label}
              </option>
            ))}
          </select>
        </div>
        {s.mode !== "always" && (
          <div>
            <label htmlFor={`sched-num-${viewer}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">
              Off-hours calls ring
            </label>
            <input
              id={`sched-num-${viewer}`}
              type="tel"
              autoComplete="tel"
              value={s.offHoursNumber}
              onChange={(e) => setS({ ...s, offHoursNumber: e.target.value })}
              placeholder="(555) 123-4567"
              className={`${field} w-48`}
            />
          </div>
        )}
      </div>
      {loops && (
        <p role="alert" className="text-sm text-[#FFC48A]">
          This is your business line. If that line forwards every call to your AI number, calls will bounce back and forth. Use a cell phone, or forward only missed calls.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
          {saving ? "Saving…" : "Save schedule"}
        </button>
        {status && (
          <p role="status" className={`text-sm ${status.kind === "ok" ? "text-accent-light" : "text-[#FF9B8A]"}`}>
            {status.text}
          </p>
        )}
      </div>

      {s.history.length > 0 && (
        <div>
          <p className="text-xs text-text-muted uppercase tracking-wide mb-1">Recent changes</p>
          <ul className="space-y-1">
            {s.history.slice(0, 5).map((h) => (
              <li key={h.at + h.summary} className="text-xs text-text-secondary">
                {new Date(h.at).toLocaleString()} · {who(h.by, viewer)}: {h.summary}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
