import "server-only";
import type { CryptoAssetSymbol } from "@/lib/crypto-payments";
import { AppError } from "../../errors";
import { PREVIEW_RATES, previewFixturesOn } from "./preview";

/*
 * Exchange-rate quotes for crypto payments (PAY-CRYPTO-01).
 *
 * A quote needs at least `minSources` independent public price sources that agree within MAX_SPREAD; the median
 * is used. If sources are down or disagree, no quote is issued (fail closed) — a wrong rate is worse than none.
 * Rates are cached for a minute so quotes don't hammer the sources. The rate, its sources and the time are stored
 * on the payment, so verification later uses the exact rate the customer was shown.
 */

export interface RateQuote {
  asset: CryptoAssetSymbol;
  /** USD per 1 unit of the asset, as a decimal string with up to 8 fraction digits. */
  usd: string;
  sources: { name: string; usd: number }[];
  at: Date;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type Source = { name: string; assets: CryptoAssetSymbol[]; read: (fetcher: Fetcher, asset: CryptoAssetSymbol) => Promise<number | null> };

/** Sources may differ by at most this fraction from the median. */
export const MAX_SPREAD = 0.015;
const CACHE_MS = 60_000;
const TIMEOUT_MS = 6_000;

const COINGECKO_ID: Record<CryptoAssetSymbol, string> = { BTC: "bitcoin", ETH: "ethereum", BNB: "binancecoin", USDT: "tether" };
const KRAKEN_PAIR: Partial<Record<CryptoAssetSymbol, string>> = { BTC: "XBTUSD", ETH: "ETHUSD", USDT: "USDTZUSD" };

const json = async (fetcher: Fetcher, url: string) => {
  const r = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" }, cache: "no-store" });
  if (!r.ok) return null;
  return (await r.json().catch(() => null)) as unknown;
};
const num = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** CoinGecko's free tier is rate-limited: one request covers all four assets and is shared for a minute. */
let geckoBatch: { at: number; data: Promise<Record<string, { usd?: unknown }> | null> } | null = null;
function gecko(fetcher: Fetcher) {
  if (!geckoBatch || Date.now() - geckoBatch.at > CACHE_MS) {
    const data = json(fetcher, `https://api.coingecko.com/api/v3/simple/price?ids=${Object.values(COINGECKO_ID).join(",")}&vs_currencies=usd`).then((j) => j as Record<string, { usd?: unknown }> | null, () => null);
    geckoBatch = { at: Date.now(), data };
  }
  return geckoBatch.data;
}

/*
 * Independent public price sources (no keys). Each asset has at least four, so one or two being down, blocked in
 * a region or rate-limited doesn't stop quotes. USD markets are preferred; BNB also uses two large USDT-quoted
 * markets, and the spread check against the USD sources refuses the quote if USDT ever drifts from USD.
 */
export const RATE_SOURCES: Source[] = [
  { name: "CoinGecko", assets: ["BTC", "ETH", "BNB", "USDT"], read: async (f, asset) => num((await gecko(f))?.[COINGECKO_ID[asset]]?.usd) },
  {
    name: "Coinbase",
    assets: ["BTC", "ETH", "USDT", "BNB"],
    read: async (f, asset) => num(((await json(f, `https://api.coinbase.com/v2/prices/${asset}-USD/spot`)) as { data?: { amount?: unknown } } | null)?.data?.amount),
  },
  {
    name: "Kraken",
    assets: ["BTC", "ETH", "USDT"],
    read: async (f, asset) => {
      const pair = KRAKEN_PAIR[asset];
      if (!pair) return null;
      const j = (await json(f, `https://api.kraken.com/0/public/Ticker?pair=${pair}`)) as { error?: unknown[]; result?: Record<string, { c?: unknown[] }> } | null;
      if (!j?.result || (Array.isArray(j.error) && j.error.length)) return null;
      return num(Object.values(j.result)[0]?.c?.[0]);
    },
  },
  {
    name: "Bitstamp",
    assets: ["BTC", "ETH", "USDT"],
    read: async (f, asset) => num(((await json(f, `https://www.bitstamp.net/api/v2/ticker/${asset.toLowerCase()}usd/`)) as { last?: unknown } | null)?.last),
  },
  {
    name: "Gemini",
    assets: ["BTC", "ETH"],
    read: async (f, asset) => num(((await json(f, `https://api.gemini.com/v1/pubticker/${asset.toLowerCase()}usd`)) as { last?: unknown } | null)?.last),
  },
  {
    name: "Binance",
    assets: ["BNB"],
    read: async (f) => num(((await json(f, "https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT")) as { price?: unknown } | null)?.price),
  },
  {
    name: "KuCoin",
    assets: ["BNB"],
    read: async (f) => num(((await json(f, "https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=BNB-USDT")) as { data?: { price?: unknown } } | null)?.data?.price),
  },
];

let fetcherOverride: Fetcher | null = null;
/** Tests only: replace the network. */
export function setRateFetcherForTests(f: Fetcher | null) {
  fetcherOverride = f;
  cache.clear();
  geckoBatch = null;
}

const cache = new Map<CryptoAssetSymbol, RateQuote>();

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** A current USD rate for one asset, or an error the customer can act on ("try again in a minute"). */
export async function quoteRate(asset: CryptoAssetSymbol, opts: { minSources: number; now?: Date } ): Promise<RateQuote> {
  const now = opts.now ?? new Date();
  if (!fetcherOverride && previewFixturesOn()) return { asset, usd: PREVIEW_RATES[asset], sources: [{ name: "Preview fixture", usd: Number(PREVIEW_RATES[asset]) }], at: now };
  const hit = cache.get(asset);
  if (hit && now.getTime() - hit.at.getTime() < CACHE_MS) return hit;
  const fetcher = fetcherOverride ?? fetch;
  const results = await Promise.all(
    RATE_SOURCES.filter((s) => s.assets.includes(asset)).map(async (s) => ({ name: s.name, usd: await s.read(fetcher, asset).catch(() => null) })),
  );
  const ok = results.filter((r): r is { name: string; usd: number } => r.usd !== null);
  const unavailable = () => new AppError("SERVICE_UNAVAILABLE", "We couldn't get a reliable exchange rate right now. Nothing was created; please try again in a minute.");
  if (ok.length < opts.minSources) throw unavailable();
  const mid = median(ok.map((r) => r.usd));
  if (ok.some((r) => Math.abs(r.usd - mid) / mid > MAX_SPREAD)) throw unavailable();
  // A stablecoin far from its peg is a market event: don't quote through it.
  if (asset === "USDT" && Math.abs(mid - 1) > 0.03) throw unavailable();
  const quote: RateQuote = { asset, usd: mid.toFixed(8), sources: ok, at: now };
  cache.set(asset, quote);
  return quote;
}

/**
 * The exact amount to send, in base units, for a USD amount at a rate: USD ÷ rate, rounded UP to the asset's
 * display precision (so a customer never under-pays by rounding), then scaled to on-chain decimals.
 */
export function cryptoAmountFor(amountCents: number, rateUsd: string, decimals: number, displayDecimals: number): bigint {
  const [i, f = ""] = rateUsd.split(".");
  const rateScaled = BigInt(i! + f.padEnd(8, "0").slice(0, 8)); // rate × 10^8
  if (rateScaled <= BigInt(0)) throw new Error("rate must be positive");
  // units(display) = ceil(cents/100 × 10^display / rate) = ceil(cents × 10^(display+8) / (100 × rateScaled))
  const num = BigInt(amountCents) * BigInt(10) ** BigInt(displayDecimals + 8);
  const den = BigInt(100) * rateScaled;
  const display = (num + den - BigInt(1)) / den;
  return display * BigInt(10) ** BigInt(decimals - displayDecimals);
}
