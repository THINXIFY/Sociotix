import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { RegisterForm } from "@/components/auth/customer-forms";
import { AuthHeading, FormSkeleton } from "@/components/auth/frame";
import { readRefCookie, REF_COOKIE } from "@/server/referrals/link";
import { normalizeCode } from "@/server/referrals/referrals";
import { CATALOG_TOTALS } from "@/lib/catalog";

// SEO-02: the sign-up page is public and indexable; one canonical URL, so ?ref= links never become separate entries.
export const metadata: Metadata = {
  title: { absolute: "Create a Free Sociotix Account | SMM Panel Sign Up" },
  description: `Sign up free for Sociotix: browse ${CATALOG_TOTALS.services} social media services across ${CATALOG_TOTALS.platforms} platforms, try Sociotix AI tools and track every order in one dashboard.`,
  alternates: { canonical: "/register" },
  robots: { index: true, follow: true },
};

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Request-time only: the referral cookie check reads the clock (Date.now), which Next.js refuses during a prerender.
  await connection();
  const sp = await searchParams;
  // REF-01: a /r/CODE link remembers the first referrer for 30 days (signed cookie); older links carry ?ref=CODE.
  // The code is only checked on the server at sign-up.
  const remembered = readRefCookie((await cookies()).get(REF_COOKIE)?.value);
  const referral = remembered ?? normalizeCode(Array.isArray(sp.ref) ? sp.ref[0] : sp.ref);
  return <RegisterForm referral={referral} />;
}

export default function Page(props: PageProps<"/register">) {
  return (
    <>
      <AuthHeading title="Create your account" description="It takes less than a minute. We'll ask you to confirm your email." />
      <Suspense fallback={<FormSkeleton />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
