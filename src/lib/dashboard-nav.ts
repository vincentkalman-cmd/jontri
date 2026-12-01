/** Dashboard routes and the old ?view= links (the "drafts ready" email uses ?view=review). Pure. */
export type NavKey = "home" | "review" | "clients" | "workforce" | "billing" | "outreach" | "leads" | "packages";

export const NAV_ITEMS: { key: NavKey; href: string; label: string }[] = [
  { key: "home", href: "/dashboard", label: "Home" },
  { key: "review", href: "/dashboard/review", label: "Review" },
  { key: "clients", href: "/dashboard/clients", label: "Clients" },
  { key: "workforce", href: "/dashboard/workforce", label: "Workforce" },
  { key: "billing", href: "/dashboard/billing", label: "Billing" },
  { key: "outreach", href: "/dashboard/outreach", label: "Outreach" },
  { key: "leads", href: "/dashboard/leads", label: "Leads" },
  { key: "packages", href: "/dashboard/packages", label: "Packages" },
];

const LEGACY: Record<string, string> = {
  review: "/dashboard/review",
  clients: "/dashboard/clients",
  leads: "/dashboard/leads",
  outreach: "/dashboard/outreach",
  packages: "/dashboard/packages",
  automations: "/dashboard/packages?tab=alacarte",
};

export function legacyViewPath(view: string | null): string | null {
  return view && Object.prototype.hasOwnProperty.call(LEGACY, view) ? LEGACY[view] : null;
}

export function activeNav(pathname: string): NavKey {
  const hit = NAV_ITEMS.find((n) => n.key !== "home" && (pathname === n.href || pathname.startsWith(n.href + "/")));
  return hit ? hit.key : "home";
}
