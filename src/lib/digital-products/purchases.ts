/** DIGITAL-PURCHASE-01: what the product page is told about buying a paid product (no secrets). */
export interface DigitalPurchaseStatus {
  signedIn: boolean;
  /** The signed-in customer already owns it. */
  owned: boolean;
  /** It can be bought right now (released, priced, and checkout is open). */
  open: boolean;
  /** Why it can't be bought, when it can't. */
  reason: string | null;
  priceCents: number | null;
  /** The signed-in customer's balance, or null when signed out. */
  balanceCents: number | null;
}
