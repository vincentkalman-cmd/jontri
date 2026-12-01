"use client";

import { LeadsPanel } from "../_components/leads/LeadsPanel";
import { PageHeader } from "@/components/app/ui";

export default function LeadsPage() {
  return (
    <>
      <PageHeader title="Leads" />
      <LeadsPanel />
    </>
  );
}
