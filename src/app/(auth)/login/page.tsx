import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/customer-forms";
import { AuthHeading, FormSkeleton } from "@/components/auth/frame";
import { getCustomerSession } from "@/server/auth";
import { safeNext } from "@/server/auth/cookies";

// SEO-02: the sign-in page is public and indexable (people search for it by brand); one canonical URL, so links
// carrying ?next= never become separate entries. The other auth pages stay noindex (see the (auth) layout).
export const metadata: Metadata = {
  title: { absolute: "Log In to Your Sociotix Account" },
  description: "Log in to Sociotix to order social media services, track every order, manage your wallet and use Sociotix AI tools and the social workspace in one dashboard.",
  alternates: { canonical: "/login" },
  robots: { index: true, follow: true },
};

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next, "/dashboard");
  const signedIn = await getCustomerSession().catch(() => null);
  if (signedIn?.session.user.emailVerifiedAt) redirect(next);
  const notice = sp.signedOut
    ? "You've been signed out."
    : sp.expired
      ? "Your session ended. Please sign in again."
      : sp.reset
        ? "Your password was updated and every device was signed out. Sign in with your new password."
        : sp.verified
          ? "Your email is confirmed. Sign in to open your dashboard."
          : undefined;
  return (
    <>
      <AuthHeading title="Welcome back" description="Sign in to your Sociotix account." />
      <LoginForm next={next} notice={notice} />
    </>
  );
}

export default function Page(props: PageProps<"/login">) {
  return (
    <Suspense fallback={<FormSkeleton />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
