import "server-only";
import type { CryptoChain, CryptoOptionMeta } from "@/lib/crypto-payments";
import { tronHex20 } from "./addresses";
import { previewFixturesOn, previewObservation } from "./preview";

/*
 * Reading a payment from the blockchain itself (PAY-CRYPTO-01). Screenshots and customer claims are never
 * evidence; these lookups are. They are read-only: public JSON-RPC for Ethereum and BNB Smart Chain, TronGrid for
 * TRON and an Esplora API for Bitcoin. No keys, wallets or signing are involved, and nothing is ever sent.
 *
 * `observeTransaction` reports what the chain says (found, succeeded, confirmations, block time, how much of the
 * expected asset reached the receiving address). `assessPayment` turns that into issues for the reviewer.
 */

export interface ChainEndpoints {
  ethereum: string[];
  bsc: string[];
  tron: string[];
  bitcoin: string[];
}

export interface ChainObservation {
  chain: CryptoChain;
  txid: string;
  /** The node answered. False means "couldn't check" — never "not paid". */
  reachable: boolean;
  found: boolean;
  success: boolean | null;
  confirmations: number;
  blockTime: string | null;
  blockNumber: number | null;
  from: string | null;
  /** Base units of the expected asset that reached the receiving address in this transaction. */
  receivedBase: string;
  /** Something else reached the receiving address (e.g. BNB instead of USDT, or another token). */
  otherAssetToAddress: boolean;
  source: string;
  error: string | null;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcherOverride: Fetcher | null = null;
/** Tests only: replace the network. */
export function setChainFetcherForTests(f: Fetcher | null) {
  fetcherOverride = f;
}
const TIMEOUT_MS = 10_000;
const doFetch = (url: string, init: RequestInit = {}) => (fetcherOverride ?? fetch)(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });

export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad32 = (hex40: string) => `0x${"0".repeat(24)}${hex40.toLowerCase().replace(/^0x/, "")}`;
const hexNum = (v: unknown) => (typeof v === "string" && /^0x[0-9a-f]+$/i.test(v) ? BigInt(v) : null);

function base(chain: CryptoChain, txid: string, source: string): ChainObservation {
  return { chain, txid, reachable: true, found: false, success: null, confirmations: 0, blockTime: null, blockNumber: null, from: null, receivedBase: "0", otherAssetToAddress: false, source, error: null };
}

/* EVM (Ethereum, BNB Smart Chain) ------------------------------------------ */

async function rpc(url: string, method: string, params: unknown[]) {
  const r = await doFetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = (await r.json()) as { result?: unknown; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? "RPC error");
  return j.result;
}

async function observeEvm(url: string, chain: "ethereum" | "bsc", txid: string, meta: CryptoOptionMeta, address: string): Promise<ChainObservation> {
  const o = base(chain, txid, new URL(url).host);
  const tx = (await rpc(url, "eth_getTransactionByHash", [txid])) as { to?: string | null; from?: string; value?: string; blockNumber?: string | null } | null;
  if (!tx) return o;
  o.found = true;
  o.from = tx.from?.toLowerCase() ?? null;
  const receipt = (await rpc(url, "eth_getTransactionReceipt", [txid])) as { status?: string; blockNumber?: string; logs?: { address?: string; topics?: string[]; data?: string }[] } | null;
  if (!receipt || !receipt.blockNumber) return o; // pending: found, not yet in a block
  o.success = receipt.status === "0x1";
  const block = Number(hexNum(receipt.blockNumber) ?? BigInt(0));
  o.blockNumber = block;
  const head = Number(hexNum(await rpc(url, "eth_blockNumber", [])) ?? BigInt(0));
  o.confirmations = head >= block ? head - block + 1 : 0;
  const b = (await rpc(url, "eth_getBlockByNumber", [receipt.blockNumber, false])) as { timestamp?: string } | null;
  const ts = hexNum(b?.timestamp);
  o.blockTime = ts !== null ? new Date(Number(ts) * 1000).toISOString() : null;
  if (!o.success) return o;

  const to = address.toLowerCase();
  const toTopic = pad32(to);
  let received = BigInt(0);
  let other = false;
  for (const log of receipt.logs ?? []) {
    if (log.topics?.[0]?.toLowerCase() !== TRANSFER_TOPIC || log.topics[2]?.toLowerCase() !== toTopic) continue;
    if (meta.token && log.address?.toLowerCase() === meta.token.contract.toLowerCase()) received += hexNum(log.data) ?? BigInt(0);
    else other = true;
  }
  const value = hexNum(tx.value) ?? BigInt(0);
  if (tx.to?.toLowerCase() === to && value > BigInt(0)) {
    if (meta.token) other = true; // native coin sent where a token was expected
    else received += value;
  }
  o.receivedBase = received.toString();
  o.otherAssetToAddress = other;
  return o;
}

/* TRON (TronGrid) ----------------------------------------------------------- */

async function tronPost(baseUrl: string, path: string, body: unknown) {
  const r = await doFetch(`${baseUrl.replace(/\/$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as Record<string, unknown>;
}

async function observeTron(baseUrl: string, txid: string, meta: CryptoOptionMeta, address: string): Promise<ChainObservation> {
  const o = base("tron", txid, new URL(baseUrl).host);
  // The solidity node only returns transactions that are irreversible (solidified).
  let info = await tronPost(baseUrl, "/walletsolidity/gettransactioninfobyid", { value: txid });
  const solid = Boolean(info.id);
  if (!solid) {
    info = await tronPost(baseUrl, "/wallet/gettransactioninfobyid", { value: txid });
    if (!info.id) {
      const pending = await tronPost(baseUrl, "/wallet/gettransactionbyid", { value: txid });
      o.found = Boolean(pending.txID);
      return o;
    }
  }
  o.found = true;
  const receipt = (info.receipt ?? {}) as { result?: string };
  // `result: "FAILED"` marks a failed transaction; smart-contract calls also report receipt.result.
  o.success = info.result !== "FAILED" && (receipt.result === undefined || receipt.result === "SUCCESS");
  o.blockNumber = typeof info.blockNumber === "number" ? info.blockNumber : null;
  o.blockTime = typeof info.blockTimeStamp === "number" ? new Date(info.blockTimeStamp).toISOString() : null;
  const now = await tronPost(baseUrl, "/wallet/getnowblock", {});
  const head = Number(((now.block_header as { raw_data?: { number?: number } } | undefined)?.raw_data?.number) ?? 0);
  o.confirmations = o.blockNumber !== null && head >= o.blockNumber ? head - o.blockNumber + 1 : 0;
  if (!solid) o.confirmations = Math.min(o.confirmations, 18); // not yet irreversible: never enough
  if (!o.success) return o;

  const to = tronHex20(address);
  const contract = meta.token ? tronHex20(meta.token.contract) : null;
  let received = BigInt(0);
  let other = false;
  for (const log of (info.log ?? []) as { address?: string; topics?: string[]; data?: string }[]) {
    if (`0x${log.topics?.[0] ?? ""}`.toLowerCase() !== TRANSFER_TOPIC || !to || (log.topics?.[2] ?? "").toLowerCase() !== pad32(to).slice(2)) continue;
    if (contract && (log.address ?? "").toLowerCase().replace(/^41/, "") === contract) received += BigInt(`0x${log.data || "0"}`);
    else other = true;
  }
  o.receivedBase = received.toString();
  o.otherAssetToAddress = other;
  return o;
}

/* Bitcoin (Esplora: mempool.space / blockstream.info) ----------------------- */

async function observeBitcoin(baseUrl: string, txid: string, address: string): Promise<ChainObservation> {
  const root = baseUrl.replace(/\/$/, "");
  const o = base("bitcoin", txid, new URL(baseUrl).host);
  const r = await doFetch(`${root}/tx/${txid}`, { headers: { accept: "application/json" } });
  if (r.status === 404 || r.status === 400) return o;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const tx = (await r.json()) as { status?: { confirmed?: boolean; block_height?: number; block_time?: number }; vout?: { scriptpubkey_address?: string; value?: number }[]; vin?: { prevout?: { scriptpubkey_address?: string } }[] };
  o.found = true;
  o.success = true; // a Bitcoin transaction that's in the mempool or a block is valid by definition
  o.from = tx.vin?.[0]?.prevout?.scriptpubkey_address ?? null;
  let received = BigInt(0);
  for (const v of tx.vout ?? []) if (v.scriptpubkey_address === address && Number.isSafeInteger(v.value)) received += BigInt(v.value!);
  o.receivedBase = received.toString();
  if (tx.status?.confirmed && typeof tx.status.block_height === "number") {
    o.blockNumber = tx.status.block_height;
    o.blockTime = typeof tx.status.block_time === "number" ? new Date(tx.status.block_time * 1000).toISOString() : null;
    const h = await doFetch(`${root}/blocks/tip/height`);
    const head = h.ok ? Number((await h.text()).trim()) : NaN;
    o.confirmations = Number.isFinite(head) && head >= o.blockNumber ? head - o.blockNumber + 1 : 1;
  }
  return o;
}

/**
 * What the blockchain says about one transaction, trying each configured endpoint in turn. Never throws: an
 * unreachable chain comes back as `reachable: false` with the error, so a reviewer can retry later.
 */
export async function observeTransaction(endpoints: ChainEndpoints, meta: CryptoOptionMeta, txid: string, address: string): Promise<ChainObservation> {
  if (!fetcherOverride && previewFixturesOn()) return previewObservation(meta.chain, txid, address);
  const urls = endpoints[meta.chain];
  let lastError = "No endpoint is configured for this network.";
  for (const url of urls) {
    try {
      if (meta.chain === "ethereum" || meta.chain === "bsc") return await observeEvm(url, meta.chain, txid, meta, address);
      if (meta.chain === "tron") return await observeTron(url, txid, meta, address);
      return await observeBitcoin(url, txid, address);
    } catch (e) {
      lastError = e instanceof Error ? e.message.slice(0, 200) : "Lookup failed";
    }
  }
  return { ...base(meta.chain, txid, urls[0] ? new URL(urls[0]).host : "none"), reachable: false, error: lastError };
}

/* Assessment ---------------------------------------------------------------- */

export type IssueCode =
  | "unreachable"
  | "not_found"
  | "pending"
  | "failed"
  | "no_transfer"
  | "wrong_asset"
  | "underpaid"
  | "overpaid"
  | "confirmations"
  | "before_quote"
  | "after_quote_expiry";

export interface Issue {
  code: IssueCode;
  /** Blocking issues can't be overridden: reject the payment or wait. Others need the reviewer's explicit acknowledgement. */
  blocking: boolean;
  message: string;
}

export interface Assessment {
  observation: ChainObservation;
  expectedBase: string;
  requiredConfirmations: number;
  issues: Issue[];
  /** Nothing blocking: the payment may be recorded (with any acknowledgements). */
  verifiable: boolean;
  checkedAt: string;
}

/** Overpayments within this fraction are treated as rounding (wallets that add a dust remainder). */
export const OVERPAY_TOLERANCE = 0.005;
/** A transaction mined this long before the quote can't be a payment for it (reused or unrelated). */
export const BEFORE_QUOTE_GRACE_MS = 5 * 60_000;

export function assessPayment(
  observation: ChainObservation,
  expected: { base: bigint; decimals: number; displayDecimals: number; symbol: string; confirmations: number; quotedAt: Date; quoteExpiresAt: Date },
  checkedAt = new Date(),
): Assessment {
  const issues: Issue[] = [];
  const amount = (b: bigint) => {
    const s = b.toString().padStart(expected.decimals + 1, "0");
    const frac = s.slice(-expected.decimals).slice(0, Math.max(expected.displayDecimals, 8)).replace(/0+$/, "");
    return `${s.slice(0, -expected.decimals)}${frac ? `.${frac}` : ""} ${expected.symbol}`;
  };
  const o = observation;
  const received = BigInt(o.receivedBase);
  if (!o.reachable) issues.push({ code: "unreachable", blocking: true, message: `The ${o.chain} network couldn't be checked right now (${o.error ?? "no response"}). Try again shortly.` });
  else if (!o.found) issues.push({ code: "not_found", blocking: true, message: "This transaction hash wasn't found on the selected network. Check the hash, or whether the customer used a different network." });
  else if (o.success === null) issues.push({ code: "pending", blocking: true, message: "The transaction is still pending and not yet in a block." });
  else if (!o.success) issues.push({ code: "failed", blocking: true, message: "The transaction failed on the blockchain; no funds moved." });
  else {
    if (received === BigInt(0)) {
      issues.push(
        o.otherAssetToAddress
          ? { code: "wrong_asset", blocking: true, message: `Funds reached the receiving address, but not ${expected.symbol} on this network (a different coin or token was sent).` }
          : { code: "no_transfer", blocking: true, message: `This transaction didn't send ${expected.symbol} to the receiving address.` },
      );
    } else if (received < expected.base) {
      issues.push({ code: "underpaid", blocking: true, message: `Underpaid: received ${amount(received)}, expected ${amount(expected.base)}. It can't be credited; reject it and resolve the difference with the customer.` });
    } else if (Number(received - expected.base) > Number(expected.base) * OVERPAY_TOLERANCE) {
      issues.push({ code: "overpaid", blocking: false, message: `Overpaid: received ${amount(received)}, expected ${amount(expected.base)}. Only the quoted amount is credited; the excess needs manual handling.` });
    }
    if (o.confirmations < expected.confirmations) issues.push({ code: "confirmations", blocking: true, message: `${o.confirmations} of ${expected.confirmations} required confirmations. Wait and check again.` });
    if (o.blockTime) {
      const t = Date.parse(o.blockTime);
      if (t < expected.quotedAt.getTime() - BEFORE_QUOTE_GRACE_MS) issues.push({ code: "before_quote", blocking: true, message: "This transaction was made before the quote was issued, so it can't be the payment for it (possible reuse of an old payment)." });
      else if (t > expected.quoteExpiresAt.getTime()) issues.push({ code: "after_quote_expiry", blocking: false, message: "Paid after the quote expired: the exchange rate may have moved since the quote." });
    }
  }
  return { observation: o, expectedBase: expected.base.toString(), requiredConfirmations: expected.confirmations, issues, verifiable: !issues.some((i) => i.blocking), checkedAt: checkedAt.toISOString() };
}
