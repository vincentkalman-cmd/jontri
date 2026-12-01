"use client";

import { OutreachDashboard } from "../_components/outreach/OutreachDashboard";
import { PageHeader } from "@/components/app/ui";

export default function OutreachPage() {
  return (
    <>
      <PageHeader title="Outreach" />
      <OutreachDashboard />
    </>
  );
}
