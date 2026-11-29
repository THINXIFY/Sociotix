import { redirect } from "next/navigation";

/** The crypto queue, held funds and wallets now live in the Payments workspace; old links keep working. */
export default async function Page(props: PageProps<"/admin/payments/crypto">) {
  const sp = await props.searchParams;
  const tab = sp.tab === "wallets" || sp.tab === "held" ? sp.tab : null;
  redirect(tab ? `/admin/payments?tab=${tab}` : "/admin/payments");
}
