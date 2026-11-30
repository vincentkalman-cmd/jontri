"use client";

export function SignOutButton({ className = "" }: { className?: string }) {
  async function signOut() {
    await fetch("/api/client-auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign("/sign-in");
  }
  return (
    <button type="button" onClick={signOut} className={`min-h-11 px-3 text-sm text-text-secondary hover:text-accent active:text-accent-dark transition-colors cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-accent ${className}`}>
      Sign out
    </button>
  );
}
