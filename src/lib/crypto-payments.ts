/**
 * PAY-CRYPTO-01: manual cryptocurrency payments. Client-safe definitions only.
 *
 * Exactly five payment options exist, fixed in code and in the database (CHECK). Each is one asset on one network
 * with one receiving wallet. Nothing here talks to a payment gateway: customers pay a wallet Sociotix controls,
 * submit the transaction hash, and two staff members verify the transaction on the blockchain itself.
 */

export const CRYPTO_OPTION_IDS = ["usdt_bep20", "usdt_trc20", "btc", "eth", "bnb_bep20"] as const;
export type CryptoOptionId = (typeof CRYPTO_OPTION_IDS)[number];
export type CryptoChain = "bsc" | "tron" | "bitcoin" | "ethereum";
export type CryptoAssetSymbol = "USDT" | "BTC" | "ETH" | "BNB";

export interface CryptoOptionMeta {
  id: CryptoOptionId;
  asset: CryptoAssetSymbol;
  assetName: string;
  chain: CryptoChain;
  /** How the network is named to customers, exactly as wallets and exchanges name it. */
  networkLabel: string;
  /** The token standard badge (BEP20, TRC20, …) or the chain name for a native coin. */
  badge: string;
  /** Token contract for tokens; null for a chain's native coin. */
  token: { contract: string; decimals: number } | null;
  /** On-chain decimals of the amount (native coin or token). */
  decimals: number;
  /** Decimals shown to and sent by the customer. The quoted amount is rounded UP to this precision. */
  displayDecimals: number;
  /** Address family, for validation and the explorer. */
  addressKind: "evm" | "tron" | "bitcoin";
  color: string;
  /** Plain-language warning shown next to the address. */
  warning: string;
  /** Default and minimum confirmations before staff may record the payment. */
  confirmations: { default: number; min: number; max: number };
  defaultLimitsCents: { min: number; max: number };
}

export const USDT_BEP20_CONTRACT = "0x55d398326f99059ff775485246999027b3197955";
export const USDT_TRC20_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

export const CRYPTO_OPTIONS: Record<CryptoOptionId, CryptoOptionMeta> = {
  usdt_bep20: {
    id: "usdt_bep20",
    asset: "USDT",
    assetName: "Tether USD",
    chain: "bsc",
    networkLabel: "BNB Smart Chain (BEP20)",
    badge: "BEP20",
    token: { contract: USDT_BEP20_CONTRACT, decimals: 18 },
    decimals: 18,
    displayDecimals: 2,
    addressKind: "evm",
    color: "#26A17B",
    warning: "Send only USDT on BNB Smart Chain (BEP20). USDT sent on Ethereum, TRON or any other network can't be recovered.",
    confirmations: { default: 15, min: 10, max: 200 },
    defaultLimitsCents: { min: 500, max: 500_000 },
  },
  usdt_trc20: {
    id: "usdt_trc20",
    asset: "USDT",
    assetName: "Tether USD",
    chain: "tron",
    networkLabel: "TRON (TRC20)",
    badge: "TRC20",
    token: { contract: USDT_TRC20_CONTRACT, decimals: 6 },
    decimals: 6,
    displayDecimals: 2,
    addressKind: "tron",
    color: "#26A17B",
    warning: "Send only USDT on TRON (TRC20). USDT sent on any other network can't be recovered.",
    confirmations: { default: 20, min: 19, max: 200 },
    defaultLimitsCents: { min: 500, max: 500_000 },
  },
  btc: {
    id: "btc",
    asset: "BTC",
    assetName: "Bitcoin",
    chain: "bitcoin",
    networkLabel: "Bitcoin",
    badge: "Bitcoin",
    token: null,
    decimals: 8,
    displayDecimals: 8,
    addressKind: "bitcoin",
    color: "#F7931A",
    warning: "Send only BTC on the Bitcoin network. Wrapped BTC or BTC on other networks can't be recovered.",
    confirmations: { default: 2, min: 1, max: 12 },
    defaultLimitsCents: { min: 1_000, max: 500_000 },
  },
  eth: {
    id: "eth",
    asset: "ETH",
    assetName: "Ethereum",
    chain: "ethereum",
    networkLabel: "Ethereum (ERC20)",
    badge: "ERC20",
    token: null,
    decimals: 18,
    displayDecimals: 6,
    addressKind: "evm",
    color: "#627EEA",
    warning: "Send only ETH on Ethereum mainnet. ETH on Arbitrum, Base, BNB Smart Chain or any other network can't be recovered.",
    confirmations: { default: 12, min: 6, max: 100 },
    defaultLimitsCents: { min: 1_000, max: 500_000 },
  },
  bnb_bep20: {
    id: "bnb_bep20",
    asset: "BNB",
    assetName: "BNB",
    chain: "bsc",
    networkLabel: "BNB Smart Chain (BEP20)",
    badge: "BEP20",
    token: null,
    decimals: 18,
    displayDecimals: 6,
    addressKind: "evm",
    color: "#F0B90B",
    warning: "Send only BNB on BNB Smart Chain (BEP20). BNB on the old Beacon Chain (BEP2) or other networks can't be recovered.",
    confirmations: { default: 15, min: 10, max: 200 },
    defaultLimitsCents: { min: 500, max: 500_000 },
  },
};

export const CHAIN_LABEL: Record<CryptoChain, string> = { bsc: "BNB Smart Chain", tron: "TRON", bitcoin: "Bitcoin", ethereum: "Ethereum" };
/** The deposit `processor` (and ledger clearing account) for each chain. */
export const CHAIN_PROCESSOR: Record<CryptoChain, string> = { bsc: "crypto_bsc", tron: "crypto_tron", bitcoin: "crypto_bitcoin", ethereum: "crypto_ethereum" };

export const isCryptoOptionId = (v: unknown): v is CryptoOptionId => typeof v === "string" && (CRYPTO_OPTION_IDS as readonly string[]).includes(v);

/** Public block-explorer links (read-only; nothing is sent to them but the hash or address in the URL). */
export function explorerTxUrl(chain: CryptoChain, txid: string) {
  const t = encodeURIComponent(txid);
  switch (chain) {
    case "bsc":
      return `https://bscscan.com/tx/${t}`;
    case "ethereum":
      return `https://etherscan.io/tx/${t}`;
    case "tron":
      return `https://tronscan.org/#/transaction/${t}`;
    case "bitcoin":
      return `https://mempool.space/tx/${t}`;
  }
}
export function explorerAddressUrl(chain: CryptoChain, address: string) {
  const a = encodeURIComponent(address);
  switch (chain) {
    case "bsc":
      return `https://bscscan.com/address/${a}`;
    case "ethereum":
      return `https://etherscan.io/address/${a}`;
    case "tron":
      return `https://tronscan.org/#/address/${a}`;
    case "bitcoin":
      return `https://mempool.space/address/${a}`;
  }
}

/** A transaction hash in its canonical form for the chain, or null if it can't be one. */
export function normalizeTxid(chain: CryptoChain, raw: string): string | null {
  const v = raw.trim();
  if (chain === "bsc" || chain === "ethereum") return /^(0x)?[0-9a-fA-F]{64}$/.test(v) ? `0x${v.replace(/^0x/, "").toLowerCase()}` : null;
  return /^[0-9a-fA-F]{64}$/.test(v) ? v.toLowerCase() : null;
}

/** The amount a customer sends, as shown: stablecoins keep their cents ("75.00"); other coins drop trailing zeros. */
export function displayAmount(base: string | bigint, decimals: number, displayDecimals: number): string {
  const v = formatUnits(base, decimals, displayDecimals);
  if (displayDecimals > 2) return v;
  const [i, f = ""] = v.split(".");
  return `${i}.${f.padEnd(displayDecimals, "0")}`;
}

/** Base units (bigint as a decimal string) → a fixed-precision decimal string, e.g. ("1234500", 6) → "1.2345". */
export function formatUnits(base: string | bigint, decimals: number, maxFraction = decimals): string {
  const n = BigInt(base);
  const neg = n < BigInt(0);
  const abs = neg ? -n : n;
  const s = abs.toString().padStart(decimals + 1, "0");
  const int = s.slice(0, s.length - decimals);
  let frac = s.slice(s.length - decimals).slice(0, maxFraction).replace(/0+$/, "");
  if (!frac && maxFraction === 0) frac = "";
  return `${neg ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}

/* Customer-facing shapes ---------------------------------------------------- */

export interface CryptoOptionPublic {
  id: CryptoOptionId;
  chain: CryptoChain;
  asset: CryptoAssetSymbol;
  assetName: string;
  networkLabel: string;
  badge: string;
  color: string;
  warning: string;
  minCents: number;
  maxCents: number;
  confirmations: number;
}

export interface CryptoAvailability {
  /** Crypto payments are switched on for this deployment and at least one wallet is enabled. */
  open: boolean;
  /** Public checkout (ordering) is open, so a payment can be linked to an order. */
  checkoutOpen: boolean;
  reason: string | null;
  options: CryptoOptionPublic[];
  quoteMinutes: number;
}

/** What the customer sees for one crypto payment. */
export type CryptoPaymentStage = "awaiting_payment" | "pending_verification" | "approved" | "rejected" | "expired" | "cancelled";

export const CRYPTO_STAGE_META: Record<CryptoPaymentStage, { label: string; tone: "pending" | "review" | "ok" | "closed" | "bad"; explain: string }> = {
  awaiting_payment: { label: "Awaiting payment", tone: "pending", explain: "Send the exact amount, then submit your transaction hash and a screenshot." },
  pending_verification: { label: "Pending verification", tone: "review", explain: "We're checking your transaction on the blockchain. Two team members verify every payment." },
  approved: { label: "Approved", tone: "ok", explain: "Verified on the blockchain and approved." },
  rejected: { label: "Rejected", tone: "bad", explain: "This payment was rejected. Nothing was added to your balance." },
  expired: { label: "Expired", tone: "closed", explain: "This quote expired before a payment was submitted." },
  cancelled: { label: "Cancelled", tone: "closed", explain: "You cancelled this payment request." },
};

export interface CryptoPaymentView {
  reference: string;
  stage: CryptoPaymentStage;
  statusReason: string | null;
  option: CryptoOptionPublic;
  amountCents: number;
  /** The exact amount to send, as a decimal string in the asset (e.g. "25.01"). */
  cryptoAmount: string;
  rateUsd: string;
  address: string;
  /** SVG QR code as a data: URL (address, plus amount for Bitcoin). Only while awaiting payment. */
  qr: string | null;
  quotedAt: string;
  quoteExpiresAt: string;
  quoteExpired: boolean;
  /** Payments must be submitted (hash + screenshot) by this time. */
  submitBy: string;
  txid: string | null;
  submittedAt: string | null;
  explorerUrl: string | null;
  order: { serviceName: string; platformName: string; quantity: number; link: string | null; reference: string | null; outcome: "pending" | "placed" | "not_placed"; outcomeReason: string | null } | null;
  /** DIGITAL-PURCHASE-01: the paid digital product this payment unlocks (reference = the purchase, once placed). */
  product: { title: string; slug: string; priceCents: number; reference: string | null; outcome: "pending" | "placed" | "not_placed"; outcomeReason: string | null } | null;
  createdAt: string;
  creditedAt: string | null;
  /** Funds that arrived but weren't credited in full (excess, underpayment, wrong coin…), held until returned or credited. */
  held: { reasonLabel: string; amount: string | null; usdCents: number | null; status: "open" | "returned" | "credited"; resolvedAt: string | null }[];
}
