import { BOOKING_URL } from "@/lib/constants";
import { mockupBtn } from "./ui";

export default function MockupNotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg-primary px-6 text-center text-text-primary">
      <div className="max-w-md">
        <h1 className="font-display text-3xl tracking-tight">This mockup isn&apos;t available</h1>
        <p className="mt-3 leading-relaxed text-text-secondary">It may have expired. Book a call and we&apos;ll build you one.</p>
        <a href={BOOKING_URL} className={`${mockupBtn} mt-6 inline-block bg-accent text-accent-ink`}>Book a free strategy call</a>
      </div>
    </main>
  );
}
