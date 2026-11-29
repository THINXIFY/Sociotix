import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthHeading, FormSkeleton } from "@/components/auth/frame";
import { SecondStepSetup } from "@/components/auth/staff-forms";
import { getStaffSession } from "@/server/auth";
import { beginMfaEnrollment, secondStepMethods } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";

export const metadata: Metadata = { title: "Set up two-step verification" };

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await getStaffSession().catch(() => null);
  if (!ctx) redirect("/admin/login");
  const methods = await secondStepMethods(getDb(), ctx.session.userId);
  // Set up but not verified in this session: verify first.
  if (!ctx.mfaComplete && (methods.authenticator || methods.pin)) redirect("/admin/mfa");
  // Already complete (e.g. the re-render right after enrolling): keep the same component so the one-time recovery
  // codes stay on screen; a later visit just shows a link onward. `?add=authenticator` adds an app to a PIN account.
  if (ctx.mfaComplete && (methods.authenticator || sp.add !== "authenticator"))
    return (
      <>
        <AuthHeading eyebrow="Required for staff" title="Two-step verification is on" />
        <SecondStepSetup qr="" secret="" completed />
      </>
    );
  const { qr, secret } = await beginMfaEnrollment(getDb(), ctx.session);
  return (
    <>
      <AuthHeading
        eyebrow="Required for staff"
        title={ctx.mfaComplete ? "Add an authenticator app" : "Set up two-step verification"}
        description={ctx.mfaComplete ? "Scan the code, then enter the code it shows. You can keep or remove your PIN afterwards." : "Staff accounts need a second step after the password: an authenticator app (recommended) or a 5-digit PIN."}
      />
      <SecondStepSetup qr={qr} secret={secret} allowPin={!ctx.mfaComplete} />
    </>
  );
}

export default function Page(props: PageProps<"/admin/mfa/setup">) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
