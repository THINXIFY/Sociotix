import type { Metadata } from "next";
import { LiveReferrals } from "@/components/dashboard/live-referrals";

export const metadata: Metadata = { title: "Referrals & Rewards" };

export default function ReferralsPage() {
  // REF-01: always the customer's real link and referrals, in demo mode too. No illustrative earnings are shown.
  return <LiveReferrals />;
}
