"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { DashboardHeader, type DashboardView } from "./_components/DashboardHeader";
import { StatsBar } from "./_components/StatsBar";
import { TierSelector } from "./_components/tiers/TierSelector";
import { TierDeployModal } from "./_components/tiers/TierDeployModal";
import { AlaCarteGrid, type AutomationService } from "./_components/tiers/AlaCarteGrid";
import ClientList from "./_components/clients/ClientList";
import ClientDetail from "./_components/clients/ClientDetail";
import NewClientModal from "./_components/clients/NewClientModal";
import DeployModal from "./_components/deploy/DeployModal";
import QuickDeployModal from "./_components/deploy/QuickDeployModal";
import { OutreachDashboard } from "./_components/outreach/OutreachDashboard";
import { LeadsPanel } from "./_components/leads/LeadsPanel";
import { ReviewPanel } from "./_components/review/ReviewPanel";
import type { Tier } from "@/lib/tiers";

import type { DashboardClient as Client } from "@/lib/dashboard-client";

export default function DashboardPage() {
  const router = useRouter();
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<DashboardView>("packages");
  const [reviewCount, setReviewCount] = useState(0);

  // Drafts waiting for review: count on the tab; ?view=review (from the "drafts ready" email) opens the tab.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("view") === "review") setView("review");
    fetch("/api/review")
      .then((r) => (r.ok ? r.json() : { cards: [] }))
      .then((d) => setReviewCount((d.cards || []).filter((c: { kind: string }) => c.kind === "review").length + (d.alerts || []).length))
      .catch(() => {});
  }, []);

  // Client state
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [showNewClient, setShowNewClient] = useState(false);

  // Deploy state
  const [deployService, setDeployService] = useState<AutomationService | null>(null);
  const [showQuickDeploy, setShowQuickDeploy] = useState(false);
  const [deployTier, setDeployTier] = useState<Tier | null>(null);

  useEffect(() => {
    fetchClients();
  }, []);

  async function fetchClients() {
    try {
      const res = await fetch("/api/clients");
      const data = await res.json();
      setClients(data.clients || []);
    } catch {
      /* empty */
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    await fetch("/api/auth", { method: "DELETE" });
    router.push("/sign-in?owner");
  }

  async function removeClient(slug: string) {
    if (!confirm(`Remove client "${slug}"? This only removes from the database.`)) return;
    await fetch(`/api/clients/${slug}`, { method: "DELETE" });
    setSelectedClient(null);
    fetchClients();
  }

  // Computed stats
  const activeCount = clients.filter((c) => c.status === "active").length;
  const totalServices = clients.reduce(
    (sum, c) => sum + Object.keys(c.services || {}).length,
    0
  );
  const pendingServices = clients.reduce(
    (sum, c) =>
      sum +
      Object.values(c.services || {}).filter((s) => s.status === "pending")
        .length,
    0
  );

  return (
    <>
      <SiteNav minimal />
      <main className="min-h-screen bg-bg-primary pt-10 pb-16">
        <div className="max-w-[1200px] mx-auto px-6">
          <DashboardHeader
            view={view}
            onViewChange={setView}
            reviewCount={reviewCount}
            onQuickDeploy={() => setShowQuickDeploy(true)}
            onNewClient={() => setShowNewClient(true)}
            onSignOut={signOut}
          />

          {/* Packages (Tiers) View */}
          {view === "packages" && (
            <TierSelector
              onDeployTier={setDeployTier}
              onSwitchToAlaCarte={() => setView("automations")}
            />
          )}

          {/* A La Carte (Automations) View */}
          {view === "automations" && (
            <AlaCarteGrid onDeployService={setDeployService} />
          )}

          {/* Clients View */}
          {view === "clients" && (
            <>
              <StatsBar
                activeClients={activeCount}
                totalServices={totalServices}
                pendingServices={pendingServices}
                totalClients={clients.length}
              />
              <div className="flex gap-6">
                <div
                  className={`transition-[color,background-color,border-color,box-shadow,opacity,transform] ${
                    selectedClient
                      ? "w-1/3 flex-shrink-0"
                      : "w-full"
                  }`}
                >
                  <ClientList
                    clients={clients}
                    selectedClient={selectedClient}
                    loading={loading}
                    onSelectClient={(c) => setSelectedClient(c)}
                    onNewClient={() => setShowNewClient(true)}
                  />
                </div>
                {selectedClient && (
                  <div className="flex-1 min-w-0">
                    <ClientDetail
                      client={selectedClient}
                      onClose={() => setSelectedClient(null)}
                      onRemove={removeClient}
                      onUpdated={async (updated) => {
                        if (updated) setSelectedClient(updated);
                        const res = await fetch("/api/clients");
                        const data = await res.json().catch(() => ({ clients: [] }));
                        const list: Client[] = data.clients || [];
                        setClients(list);
                        if (!updated) setSelectedClient((cur) => (cur ? list.find((c) => c.slug === cur.slug) || null : null));
                      }}
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {/* Outreach View */}
          {view === "outreach" && <OutreachDashboard />}
          {view === "leads" && <LeadsPanel />}
          {view === "review" && <ReviewPanel onCountChange={setReviewCount} />}

          {/* Modals */}
          {deployService && (
            <DeployModal
              service={deployService}
              onClose={() => setDeployService(null)}
              onDeployed={fetchClients}
            />
          )}

          {showQuickDeploy && (
            <QuickDeployModal
              onClose={() => setShowQuickDeploy(false)}
              onDeployed={fetchClients}
            />
          )}

          {showNewClient && (
            <NewClientModal
              onClose={() => setShowNewClient(false)}
              onCreated={fetchClients}
            />
          )}

          {deployTier && (
            <TierDeployModal
              tier={deployTier}
              onClose={() => setDeployTier(null)}
              onDeployed={fetchClients}
            />
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
