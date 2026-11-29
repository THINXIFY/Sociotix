import type { Metadata } from "next";
import { SectionGate } from "@/components/admin/section-gate";
import { CryptoPayments } from "@/components/admin/crypto-payments";

export const metadata: Metadata = { title: "Crypto payments" };

/** PAY-CRYPTO-01 review queue and receiving wallets. Real records only, so demo mode shows an explanation instead. */
function DemoNotice() {
  return (
    <div className="mx-auto max-w-[96rem] px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="font-heading text-[1.6rem] font-extrabold">Crypto payments</h1>
      <p className="mt-2 max-w-xl text-muted-foreground">Crypto payments use real records only. Turn demo mode off to review payments and manage the receiving wallets.</p>
    </div>
  );
}

export default function Page() {
  return (
    <SectionGate section="payments" live={<CryptoPayments />}>
      <DemoNotice />
    </SectionGate>
  );
}
