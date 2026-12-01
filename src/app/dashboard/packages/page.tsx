"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDashboard } from "../_components/DashboardShell";
import { TierSelector } from "../_components/tiers/TierSelector";
import { TierDeployModal } from "../_components/tiers/TierDeployModal";
import { AlaCarteGrid, type AutomationService } from "../_components/tiers/AlaCarteGrid";
import DeployModal from "../_components/deploy/DeployModal";
import { PageHeader, focusRing } from "@/components/app/ui";
import type { Tier } from "@/lib/tiers";

function PackagesInner() {
  const { reloadClients } = useDashboard();
  const router = useRouter();
  const alaCarte = useSearchParams().get("tab") === "alacarte";
  const [deployTier, setDeployTier] = useState<Tier | null>(null);
  const [deployService, setDeployService] = useState<AutomationService | null>(null);
  const tab = (on: boolean) =>
    `min-h-11 cursor-pointer rounded-xl px-4 text-sm font-semibold active:scale-[.98] ${focusRing} ${
      on ? "bg-accent/12 text-accent" : "text-text-secondary hover:bg-white/[.05] hover:text-text-primary"
    }`;

  return (
    <>
      <PageHeader
        title="Packages"
        actions={
          <div role="tablist" aria-label="Packages view" className="flex gap-1 rounded-2xl bg-white/[.03] p-1">
            <button type="button" role="tab" aria-selected={!alaCarte} className={tab(!alaCarte)} onClick={() => router.replace("/dashboard/packages")}>
              Packages
            </button>
            <button type="button" role="tab" aria-selected={alaCarte} className={tab(alaCarte)} onClick={() => router.replace("/dashboard/packages?tab=alacarte")}>
              À la carte
            </button>
          </div>
        }
      />
      {alaCarte ? (
        <AlaCarteGrid onDeployService={setDeployService} />
      ) : (
        <TierSelector onDeployTier={setDeployTier} onSwitchToAlaCarte={() => router.replace("/dashboard/packages?tab=alacarte")} />
      )}
      {deployService && <DeployModal service={deployService} onClose={() => setDeployService(null)} onDeployed={reloadClients} />}
      {deployTier && <TierDeployModal tier={deployTier} onClose={() => setDeployTier(null)} onDeployed={reloadClients} />}
    </>
  );
}

export default function PackagesPage() {
  return (
    <Suspense>
      <PackagesInner />
    </Suspense>
  );
}
