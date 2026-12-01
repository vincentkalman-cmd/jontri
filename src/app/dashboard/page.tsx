import { redirect } from "next/navigation";
import { legacyViewPath } from "@/lib/dashboard-nav";
import { PageHeader } from "@/components/app/ui";

export const dynamic = "force-dynamic";

export default async function DashboardHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = (await searchParams).view;
  const to = legacyViewPath(typeof v === "string" ? v : null);
  if (to) redirect(to);
  return <PageHeader title="Home" />;
}
