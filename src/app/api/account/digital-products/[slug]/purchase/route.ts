import { clientInfo, getCustomerSession, requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import {
  purchaseStatus,
  purchaseWithBalance,
} from "@/server/digital-products/purchases";
import { assertSameOrigin, privateJson, route } from "@/server/http";

type Ctx = { params: Promise<{ slug: string }> };

/** DIGITAL-PURCHASE-01: whether the caller can buy this product, already owns it, and their balance. Works signed out. */
export const GET = route<Ctx>(async (_request, { params }) => {
  const { slug } = await params;
  const db = getDb();
  const ctx = await getCustomerSession(db).catch(() => null);
  const customer =
    ctx && ctx.session.user.emailVerifiedAt
      ? { userId: ctx.session.userId, customerId: ctx.customer.id }
      : null;
  return privateJson(await purchaseStatus(db, customer, slug));
});

/** Buy the product from the balance. The server re-checks availability, price, ownership and balance. */
export const POST = route<Ctx>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireCustomer();
  const { slug } = await params;
  const result = await purchaseWithBalance(
    getDb(),
    actor,
    { slug },
    await clientInfo(),
  );
  return privateJson(result, { status: 201 });
});
