import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, panelCls } from "@/components/site/ui";
import { currentSessionEmail, businessesFor, SESSION_COOKIE } from "@/lib/client-accounts";
import { SignOutButton } from "./SignOutButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Jontri account", robots: { index: false, follow: false } };

export default async function PortalHome() {
  const email = await currentSessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
  if (!email) redirect("/sign-in");
  const list = await businessesFor(email);
  if (list.length === 1) redirect(`/p/${list[0].portal_token}`);
  return (
    <>
      <SiteNav minimal />
      <main className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-bg-primary flex items-center justify-center px-4 py-16">
        <PageGlow />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <Kicker>Client portal</Kicker>
            <h1 className="mt-4 text-4xl font-extrabold tracking-[-0.04em] leading-none text-text-primary">Choose a business</h1>
            <p className="text-text-secondary mt-4">Signed in as {email}</p>
          </div>
          <ul className={`${panelCls} p-3 space-y-1`}>
            {list.length === 0 && <li className="p-4 text-sm text-text-secondary">No businesses are linked to this email yet. Reply to any Jontri email and we&apos;ll sort it out.</li>}
            {list.map((b) => (
              <li key={b.portal_token}>
                <Link href={`/p/${b.portal_token}`} className="flex items-center justify-between rounded-xl px-4 py-3.5 text-text-primary hover:bg-white/[.05] active:bg-white/[.08] transition-colors focus-visible:outline-2 focus-visible:outline-accent">
                  <span className="font-semibold">{b.name}</span>
                  <span aria-hidden className="text-accent">→</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex justify-center"><SignOutButton /></div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
