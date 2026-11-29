import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { PRODUCT_SLUG_RE } from "@/lib/digital-products/admin";
import type { DigitalPurchaseStatus } from "@/lib/digital-products/purchases";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { digitalProductPurchases, digitalProducts } from "../db/schema";
import { AppError, errors } from "../errors";
import { openWallet, walletCode } from "../ledger/accounts";
import { balanceOf, postJournalEntry } from "../ledger/ledger";
import { checkoutEnabled } from "../orders/orders";
import { notifyUser } from "../support/notifications";

/*
 * DIGITAL-PURCHASE-01: buying a paid digital product.
 *
 *  - A product can be bought when it is published, released ("available"), paid with a price, and checkout is open
 *    (the same switch as ordering, controlled in Launch controls).
 *  - The price is charged from the customer's balance in one transaction: a `digital_sale` entry (wallet → revenue)
 *    and the purchase record. The ledger refuses a charge below zero. A crypto payment for a product credits the
 *    balance first (two staff reviews), then buys the product the same way.
 *  - One purchase per customer and product (unique), so a retry or double-click can't charge twice.
 *  - The purchase is what unlocks a paid product's downloads (see library.ts and downloads.ts).
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Actor = { userId: string; customerId: string };
type ProductRow = typeof digitalProducts.$inferSelect;

export const productPurchaseSchema = z
  .object({ slug: z.string().regex(PRODUCT_SLUG_RE).max(80) })
  .strict();
export type ProductPurchaseInput = z.infer<typeof productPurchaseSchema>;

/** What a crypto payment stores about the product it pays for (frozen with the quote). */
export interface ProductIntent {
  productId: string;
  slug: string;
  title: string;
  priceCents: number;
}

const newRef = () =>
  `PUR-${randomBytes(8).toString("hex").toUpperCase().slice(0, 10)}`;

const purchasable = (p: ProductRow) =>
  p.status === "published" &&
  p.availability === "available" &&
  p.pricing === "paid" &&
  Boolean(p.priceCents);

export async function ownsProduct(
  db: Executor,
  customerId: string,
  productId: string,
) {
  const [row] = await db
    .select({ id: digitalProductPurchases.id })
    .from(digitalProductPurchases)
    .where(
      and(
        eq(digitalProductPurchases.customerId, customerId),
        eq(digitalProductPurchases.productId, productId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** The reason a product can't be bought right now, or null. */
async function refusalFor(
  db: Executor,
  p: ProductRow | undefined,
): Promise<string | null> {
  if (!p || p.status !== "published") return "That product isn't available.";
  if (p.pricing === "free")
    return "This product is free. Download it from its page.";
  if (p.availability !== "available") return "This product isn't released yet.";
  if (!purchasable(p)) return "This product doesn't have a price yet.";
  if (!(await checkoutEnabled(db)))
    return "Purchasing isn't open yet. Nothing has been charged.";
  return null;
}

/** Checks a product can be bought by this customer and returns what will be charged. */
export async function preparePurchase(
  db: Executor,
  actor: Actor,
  input: ProductPurchaseInput,
): Promise<{ product: ProductRow; intent: ProductIntent }> {
  const { slug } = productPurchaseSchema.parse(input);
  const [product] = await db
    .select()
    .from(digitalProducts)
    .where(eq(digitalProducts.slug, slug))
    .limit(1);
  const refused = await refusalFor(db, product);
  if (refused)
    throw new AppError(
      product && product.status === "published"
        ? "FEATURE_DISABLED"
        : "NOT_FOUND",
      refused,
    );
  if (await ownsProduct(db, actor.customerId, product!.id))
    throw errors.conflict(
      "You already own this product. It's in My Digital Products.",
    );
  return {
    product: product!,
    intent: {
      productId: product!.id,
      slug: product!.slug,
      title: product!.title,
      priceCents: product!.priceCents!,
    },
  };
}

/**
 * Charges the balance and records the purchase, in the caller's transaction. Refuses (rolling back) if the customer
 * already owns it or the balance is too low.
 */
export async function insertPurchase(
  tx: Db,
  actor: Actor,
  intent: ProductIntent,
  paidWith: { method: "balance" } | { method: "crypto"; paymentRef: string },
  client: Client = {},
) {
  // Serialise this customer's purchases and orders (the same lock orders take).
  await tx.execute(sqlLockCustomer(actor.customerId));
  if (await ownsProduct(tx, actor.customerId, intent.productId))
    throw errors.conflict(
      "You already own this product. It's in My Digital Products.",
    );
  const ref = newRef();
  const wallet = await openWallet(tx, actor.customerId);
  const posted = await postJournalEntry(tx, {
    kind: "digital_sale",
    idempotencyKey: `digital:${actor.customerId}:${intent.productId}`,
    description: `Digital product ${ref}: ${intent.title}`.slice(0, 200),
    reference: { type: "digital_purchase", id: ref },
    lines: [
      { accountCode: wallet, amountCents: intent.priceCents },
      { accountCode: "revenue:digital", amountCents: -intent.priceCents },
    ],
  });
  const [row] = await tx
    .insert(digitalProductPurchases)
    .values({
      publicRef: ref,
      customerId: actor.customerId,
      productId: intent.productId,
      title: intent.title,
      priceCents: intent.priceCents,
      entryId: posted.entryId,
      paidWith: paidWith.method,
      paymentRef: paidWith.method === "crypto" ? paidWith.paymentRef : null,
    })
    .returning();
  await audit(tx, {
    actorUserId: actor.userId,
    actorType: "customer",
    action: "digital_product.purchased",
    targetType: "digital_product",
    targetId: intent.productId,
    after: {
      reference: ref,
      priceCents: intent.priceCents,
      entryId: posted.entryId,
      paidWith: paidWith.method,
      paymentRef: paidWith.method === "crypto" ? paidWith.paymentRef : null,
    },
    ip: client.ip,
    userAgent: client.userAgent,
  });
  return row!;
}

/** Buy a product from the balance. Re-checks everything on the server; nothing the client sends about price is used. */
export async function purchaseWithBalance(
  db: Db,
  actor: Actor,
  raw: unknown,
  client: Client = {},
) {
  const input = productPurchaseSchema.parse(raw);
  return db.transaction(async (tx) => {
    const { intent } = await preparePurchase(tx, actor, input);
    const row = await insertPurchase(
      tx as unknown as Db,
      actor,
      intent,
      { method: "balance" },
      client,
    );
    await notifyUser(tx, {
      userId: actor.userId,
      kind: "order",
      title: "Purchase complete",
      body: `${intent.title} is in My Digital Products.`,
      link: `/dashboard/digital-products/${intent.slug}`,
      dedupeKey: `digital:${row.id}:purchased`,
    });
    return {
      reference: row.publicRef,
      slug: intent.slug,
      priceCents: intent.priceCents,
    };
  });
}

/** What the product page needs to offer buying: never trusts the client, never assumes a purchase. */
export async function purchaseStatus(
  db: Db,
  customer: Actor | null,
  slug: string,
): Promise<DigitalPurchaseStatus> {
  if (!PRODUCT_SLUG_RE.test(slug) || slug.length > 80)
    throw errors.notFound("That product");
  const [product] = await db
    .select()
    .from(digitalProducts)
    .where(eq(digitalProducts.slug, slug))
    .limit(1);
  if (!product || product.status !== "published")
    throw errors.notFound("That product");
  const owned = customer
    ? await ownsProduct(db, customer.customerId, product.id)
    : false;
  const reason = await refusalFor(db, product);
  const balanceCents = customer
    ? await balanceOf(db, walletCode(customer.customerId)).catch(() => 0)
    : null;
  return {
    signedIn: Boolean(customer),
    owned,
    open: !reason,
    reason,
    priceCents: product.pricing === "paid" ? product.priceCents : null,
    balanceCents,
  };
}

/** The customer's purchases, newest first. */
export async function listOwnPurchases(db: Executor, customerId: string) {
  return db
    .select()
    .from(digitalProductPurchases)
    .where(eq(digitalProductPurchases.customerId, customerId))
    .orderBy(desc(digitalProductPurchases.createdAt))
    .limit(200);
}

const sqlLockCustomer = (customerId: string) =>
  sql`select id from customers where id = ${customerId} for update`;
