import { SectionGate } from "@/components/admin/section-gate";
import { Suspense } from "react";
import { LiveAdminOverview } from "@/components/admin/live-overview";

function Content() {
  // The date range lives in ?range=, which needs a Suspense boundary.
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-[88rem] animate-pulse px-4 py-8 motion-reduce:animate-none" aria-busy="true" />}>
      <LiveAdminOverview />
    </Suspense>
  );
}

export default function Page() {
  // The role check runs on the server. The overview always shows the database's real figures (also in demo mode,
  // where they are the local records), so local development and production render the same page.
  return (
    <SectionGate section="overview" live={<Content />}>
      <Content />
    </SectionGate>
  );
}
