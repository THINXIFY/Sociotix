import type { Metadata } from "next";
import { AuthFrame } from "@/components/auth/frame";

// Forgot / reset password and email verification are one-off utility pages (the last two carry private one-time links),
// so they stay out of search. /login and /register override this: they are public, indexable pages (SEO-02).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return <AuthFrame>{children}</AuthFrame>;
}
