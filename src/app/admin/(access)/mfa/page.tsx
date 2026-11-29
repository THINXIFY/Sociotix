import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthHeading, FormSkeleton } from "@/components/auth/frame";
import { MfaVerifyForm } from "@/components/auth/staff-forms";
import { getStaffSession } from "@/server/auth";
import { safeNext } from "@/server/auth/cookies";
import { secondStepMethods } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";

export const metadata: Metadata = { title: "Two-step verification" };

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await getStaffSession().catch(() => null);
  if (!ctx) redirect("/admin/login");
  if (ctx.mfaComplete) redirect(safeNext(sp.next, "/admin"));
  if (!ctx.hasAuthenticator) redirect("/admin/mfa/setup");
  const methods = await secondStepMethods(getDb(), ctx.session.userId);
  const onlyPin = methods.pin && !methods.authenticator;
  return (
    <>
      <AuthHeading
        eyebrow="Two-step verification"
        title={onlyPin ? "Enter your PIN" : "Enter your code"}
        description={onlyPin ? "Enter the 5-digit PIN you chose for your staff account." : methods.pin ? "Enter your 5-digit PIN, or the 6-digit code from your authenticator app." : "Open your authenticator app and enter the 6-digit code for Sociotix."}
      />
      <MfaVerifyForm next={safeNext(sp.next, "/admin")} methods={methods} />
    </>
  );
}

export default function Page(props: PageProps<"/admin/mfa">) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
