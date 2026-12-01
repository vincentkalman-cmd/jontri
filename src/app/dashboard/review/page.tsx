"use client";

import { useDashboard } from "../_components/DashboardShell";
import { ReviewPanel } from "../_components/review/ReviewPanel";
import { PageHeader } from "@/components/app/ui";

export default function ReviewPage() {
  const { setReviewCount } = useDashboard();
  return (
    <>
      <PageHeader title="Review" subtitle="Drafts and audit alerts waiting on you. Nothing reaches a client until you approve it." />
      <ReviewPanel onCountChange={setReviewCount} />
    </>
  );
}
