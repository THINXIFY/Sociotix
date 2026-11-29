import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CryptoAssetSymbol, CryptoChain } from "@/lib/crypto-payments";
import { getEnv } from "../../env";
import type { ChainObservation } from "./chain";

/*
 * Local preview fixtures (PAY-CRYPTO-01 QA only). With PAYMENTS_CRYPTO_PREVIEW_FIXTURES=true — which the env schema
 * accepts ONLY when APP_ENV is development, and the deploy preflight refuses — quotes use fixed rates and blockchain
 * lookups read `.local/crypto-preview/chain.json` instead of the network, so every review state can be seen
 * without real money or real transactions. `npm run dev:crypto-preview` writes that file.
 */

export const PREVIEW_CHAIN_FILE = join(process.cwd(), ".local", "crypto-preview", "chain.json");
export const PREVIEW_RATES: Record<CryptoAssetSymbol, string> = { BTC: "64000.00000000", ETH: "3200.00000000", BNB: "600.00000000", USDT: "1.00000000" };

export function previewFixturesOn(): boolean {
  try {
    const env = getEnv();
    return env.PAYMENTS_CRYPTO_PREVIEW_FIXTURES && env.APP_ENV === "development";
  } catch {
    return false;
  }
}

type FixtureTx = { chain: CryptoChain; to: string; receivedBase: string; confirmations: number; blockTime: string; success?: boolean; otherAsset?: boolean };

export function previewObservation(chain: CryptoChain, txid: string, address: string): ChainObservation {
  const all = existsSync(PREVIEW_CHAIN_FILE) ? (JSON.parse(readFileSync(PREVIEW_CHAIN_FILE, "utf8")) as Record<string, FixtureTx>) : {};
  const tx = all[txid];
  const base: ChainObservation = { chain, txid, reachable: true, found: false, success: null, confirmations: 0, blockTime: null, blockNumber: null, from: null, receivedBase: "0", otherAssetToAddress: false, source: "preview fixtures", error: null };
  if (!tx || tx.chain !== chain) return base;
  const toUs = tx.to.toLowerCase() === address.toLowerCase();
  return {
    ...base,
    found: true,
    success: tx.success ?? true,
    confirmations: tx.confirmations,
    blockTime: tx.blockTime,
    blockNumber: 1_000_000,
    from: "preview-sender",
    receivedBase: toUs && !tx.otherAsset ? tx.receivedBase : "0",
    otherAssetToAddress: toUs && Boolean(tx.otherAsset),
  };
}
