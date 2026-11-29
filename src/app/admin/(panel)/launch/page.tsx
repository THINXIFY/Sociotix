import type { Metadata } from "next";
import { LaunchControls } from "@/components/admin/launch-controls";
import { SectionGate } from "@/components/admin/section-gate";

export const metadata: Metadata = { title: "Launch controls" };

/** LAUNCH-01. Real records only, so demo mode shows an explanation instead. */
function DemoNotice() {
  return (
    <div className="mx-auto max-w-[96rem] px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="font-heading text-[1.6rem] font-extrabold">Launch controls</h1>
      <p className="mt-2 max-w-xl text-muted-foreground">Launch controls use real records only. Turn demo mode off to approve services and manage ordering and crypto payments.</p>
    </div>
  );
}

export default function Page() {
  return (
    <SectionGate section="launch" live={<LaunchControls />}>
      <DemoNotice />
    </SectionGate>
  );
}
