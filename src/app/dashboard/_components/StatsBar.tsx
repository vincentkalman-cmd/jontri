"use client";

import { Tile } from "@/components/app/ui";

interface StatsBarProps {
  activeClients: number;
  totalServices: number;
  pendingServices: number;
  totalClients: number;
}

export function StatsBar({ activeClients, totalServices, pendingServices, totalClients }: StatsBarProps) {
  return (
    <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Tile label="Active clients" value={activeClients} />
      <Tile label="Services deployed" value={totalServices} />
      <Tile label="Pending setup" value={pendingServices} tone={pendingServices > 0 ? "waiting" : undefined} />
      <Tile label="Total clients" value={totalClients} />
    </div>
  );
}
