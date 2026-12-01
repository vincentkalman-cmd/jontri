"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDashboard } from "../_components/DashboardShell";
import { StatsBar } from "../_components/StatsBar";
import ClientList from "../_components/clients/ClientList";
import ClientDetail from "../_components/clients/ClientDetail";
import { PageHeader } from "@/components/app/ui";
import type { DashboardClient as Client } from "@/lib/dashboard-client";

function ClientsInner() {
  const { clients, loading, reloadClients, openNewClient } = useDashboard();
  const params = useSearchParams();
  // ?client=<slug> (links from Home, Workforce, Billing) opens that client. The list stays the source of truth.
  const [slug, setSlug] = useState<string | null>(params.get("client"));
  const selected: Client | null = clients.find((c) => c.slug === slug) || null;
  const setSelected = (c: Client | null) => setSlug(c ? c.slug : null);

  async function removeClient(slug: string) {
    if (!confirm(`Remove client "${slug}"? This only removes from the database.`)) return;
    await fetch(`/api/clients/${slug}`, { method: "DELETE" });
    setSelected(null);
    await reloadClients();
  }

  const activeCount = clients.filter((c) => c.status === "active").length;
  const totalServices = clients.reduce((n, c) => n + Object.keys(c.services || {}).length, 0);
  const pendingServices = clients.reduce((n, c) => n + Object.values(c.services || {}).filter((s) => s.status === "pending").length, 0);

  return (
    <>
      <PageHeader title="Clients" subtitle="Everyone you're building for, and where each one is." />
      <StatsBar activeClients={activeCount} totalServices={totalServices} pendingServices={pendingServices} totalClients={clients.length} />
      <div className="flex flex-col gap-6 lg:flex-row">
        <div className={selected ? "lg:w-1/3 lg:flex-shrink-0" : "w-full"}>
          <ClientList clients={clients} selectedClient={selected} loading={loading} onSelectClient={setSelected} onNewClient={openNewClient} />
        </div>
        {selected && (
          <div className="min-w-0 flex-1">
            <ClientDetail
              client={selected}
              onClose={() => setSelected(null)}
              onRemove={removeClient}
              onUpdated={async () => {
                await reloadClients();
              }}
            />
          </div>
        )}
      </div>
    </>
  );
}

export default function ClientsPage() {
  return (
    <Suspense>
      <ClientsInner />
    </Suspense>
  );
}
