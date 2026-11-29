import { afterEach, describe, expect, it } from "vitest";
import { CRYPTO_OPTION_IDS, CRYPTO_OPTIONS, explorerTxUrl, formatUnits, normalizeTxid, USDT_BEP20_CONTRACT, USDT_TRC20_CONTRACT } from "@/lib/crypto-payments";
import { checkAddress, checkBitcoinAddress, checkEvmAddress, checkTronAddress, toChecksumAddress, tronHex20 } from "@/server/payments/crypto/addresses";
import { assessPayment, observeTransaction, setChainFetcherForTests, TRANSFER_TOPIC, type ChainEndpoints, type ChainObservation } from "@/server/payments/crypto/chain";
import { SEED_RECEIVING_ADDRESSES } from "@/server/payments/crypto/options";
import { cryptoAmountFor, MAX_SPREAD, quoteRate, RATE_SOURCES, setRateFetcherForTests } from "@/server/payments/crypto/rates";
import { launchLockViolations } from "../../scripts/ops/preflight";
import { envSchema } from "@/server/env";

/*
 * PAY-CRYPTO-01 pure logic: address checksums, amounts, exchange-rate quotes and reading payments from each
 * blockchain (with the network replaced by fixtures — no test touches a real node or price source).
 */

const OURS = "0x2f94b75535eff533378c90f8dda29cf10208b174";
const TRON_OURS = "TGrtArvSNS6SP3ZRyAERJ4FbXR8QqQGXiJ";
const BTC_OURS = "1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpF";
const EVM_TX = `0x${"ab".repeat(32)}`;
const PLAIN_TX = "cd".repeat(32);
const ENDPOINTS: ChainEndpoints = { ethereum: ["https://eth.test"], bsc: ["https://bsc.test"], tron: ["https://tron.test"], bitcoin: ["https://btc.test/api"] };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const hex = (n: bigint) => `0x${n.toString(16)}`;
const pad = (a: string) => `0x${"0".repeat(24)}${a.replace(/^0x/, "").toLowerCase()}`;

afterEach(() => {
  setChainFetcherForTests(null);
  setRateFetcherForTests(null);
});

describe("receiving addresses", () => {
  it("the five wallets from the brief all pass their checksums", () => {
    for (const id of CRYPTO_OPTION_IDS) expect(checkAddress(CRYPTO_OPTIONS[id], SEED_RECEIVING_ADDRESSES[id]).ok, id).toBe(true);
    expect(SEED_RECEIVING_ADDRESSES.usdt_bep20).toBe(OURS);
    expect(SEED_RECEIVING_ADDRESSES.eth).toBe(OURS);
    expect(SEED_RECEIVING_ADDRESSES.bnb_bep20).toBe(OURS);
    expect(checkEvmAddress(OURS)).toEqual({ ok: true, normalized: OURS, display: "0x2f94B75535EFf533378C90f8dDA29Cf10208b174" });
  });

  it("EVM: checks length, the zero address and the EIP-55 mixed-case checksum", () => {
    expect(toChecksumAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")).toBe("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
    expect(checkEvmAddress("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed").ok).toBe(true);
    expect(checkEvmAddress("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD").ok).toBe(false); // one letter's case flipped
    expect(checkEvmAddress(`0x${"0".repeat(40)}`).ok).toBe(false);
    expect(checkEvmAddress("0x2f94b75535eff533378c90f8dda29cf10208b17").ok).toBe(false);
    expect(checkEvmAddress(TRON_OURS).ok).toBe(false);
  });

  it("TRON and Bitcoin: Base58Check, Bech32 and Bech32m; a single changed character fails", () => {
    expect(checkTronAddress(TRON_OURS).ok).toBe(true);
    expect(checkTronAddress("TGrtArvSNS6SP3ZRyAERJ4FbXR8QqQGXiK").ok).toBe(false);
    expect(tronHex20(USDT_TRC20_CONTRACT)).toBe("a614f803b6fd780986a42c78ec9c7f77e6ded13c");
    expect(checkBitcoinAddress(BTC_OURS).ok).toBe(true);
    expect(checkBitcoinAddress("1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpE").ok).toBe(false);
    expect(checkBitcoinAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4").ok).toBe(true);
    expect(checkBitcoinAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5").ok).toBe(false);
    expect(checkBitcoinAddress("bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0").ok).toBe(true);
    expect(checkBitcoinAddress("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx").ok).toBe(false); // testnet
    expect(checkBitcoinAddress(OURS).ok).toBe(false);
  });

  it("only five options exist, each fixed to one asset on one network", () => {
    expect([...CRYPTO_OPTION_IDS]).toEqual(["usdt_bep20", "usdt_trc20", "btc", "eth", "bnb_bep20"]);
    expect(CRYPTO_OPTIONS.usdt_bep20.token).toEqual({ contract: USDT_BEP20_CONTRACT, decimals: 18 });
    expect(CRYPTO_OPTIONS.usdt_trc20.token).toEqual({ contract: USDT_TRC20_CONTRACT, decimals: 6 });
    expect(CRYPTO_OPTIONS.btc.token).toBeNull();
    expect(Object.values(CRYPTO_OPTIONS).every((o) => o.warning.length > 40)).toBe(true);
  });
});

describe("amounts and hashes", () => {
  it("rounds the crypto amount UP to the shown precision, so rounding never under-pays", () => {
    // $25.00 at $1.0002/USDT = 24.995000… → 25.00 (2 decimals, rounded up) → 18-decimal base units.
    expect(cryptoAmountFor(2_500, "1.00020000", 18, 2)).toBe(BigInt("25000000000000000000"));
    expect(cryptoAmountFor(2_500, "0.99990000", 6, 2)).toBe(BigInt(25_010_000)); // 25.0025 → 25.01
    // $100 at $64,000/BTC = 0.0015625 BTC → 156,250 sats.
    expect(cryptoAmountFor(10_000, "64000.00000000", 8, 8)).toBe(BigInt(156_250));
    // $10 at $3,333.33/ETH = 0.00300000300… → 0.003001 (6 dp, up).
    expect(formatUnits(cryptoAmountFor(1_000, "3333.33000000", 18, 6), 18, 6)).toBe("0.003001");
    expect(formatUnits("1234500", 6)).toBe("1.2345");
    expect(formatUnits("100000000", 8)).toBe("1");
  });

  it("normalises transaction hashes per chain and refuses anything else", () => {
    expect(normalizeTxid("bsc", EVM_TX.toUpperCase().replace("0X", "0x"))).toBe(EVM_TX);
    expect(normalizeTxid("ethereum", EVM_TX.slice(2))).toBe(EVM_TX);
    expect(normalizeTxid("tron", PLAIN_TX.toUpperCase())).toBe(PLAIN_TX);
    expect(normalizeTxid("bitcoin", `0x${PLAIN_TX}`)).toBeNull();
    expect(normalizeTxid("bsc", "0x1234")).toBeNull();
    expect(normalizeTxid("bitcoin", "not a hash")).toBeNull();
    expect(explorerTxUrl("bsc", EVM_TX)).toBe(`https://bscscan.com/tx/${EVM_TX}`);
    expect(explorerTxUrl("tron", PLAIN_TX)).toBe(`https://tronscan.org/#/transaction/${PLAIN_TX}`);
  });
});

describe("exchange-rate quotes", () => {
  const prices = (p: Record<string, number | null>) => async (url: string) => {
    const pick = (name: string) => (p[name] === null || p[name] === undefined ? new Response("down", { status: 503 }) : null);
    if (url.includes("coingecko")) return pick("CoinGecko") ?? json({ bitcoin: { usd: p.CoinGecko }, tether: { usd: p.CoinGecko }, binancecoin: { usd: p.CoinGecko }, ethereum: { usd: p.CoinGecko } });
    if (url.includes("coinbase")) return pick("Coinbase") ?? json({ data: { amount: String(p.Coinbase) } });
    if (url.includes("kraken")) return pick("Kraken") ?? json({ error: [], result: { PAIR: { c: [String(p.Kraken), "1"] } } });
    if (url.includes("binance")) return pick("Binance") ?? json({ price: String(p.Binance) });
    if (url.includes("bitstamp")) return pick("Bitstamp") ?? json({ last: String(p.Bitstamp) });
    if (url.includes("gemini")) return pick("Gemini") ?? json({ last: String(p.Gemini) });
    if (url.includes("kucoin")) return pick("KuCoin") ?? json({ data: { price: String(p.KuCoin) } });
    return new Response("?", { status: 404 });
  };

  it("uses the median of agreeing sources and records them", async () => {
    setRateFetcherForTests(prices({ CoinGecko: 64_000, Coinbase: 64_100, Kraken: 64_050 }));
    const q = await quoteRate("BTC", { minSources: 2 });
    expect(q.usd).toBe("64050.00000000");
    expect(q.sources.map((s) => s.name).sort()).toEqual(["CoinGecko", "Coinbase", "Kraken"]);
    // Every asset has at least four independent sources, so a blocked or rate-limited source can't stop quotes.
    for (const a of ["BTC", "ETH", "BNB", "USDT"] as const) expect(RATE_SOURCES.filter((s) => s.assets.includes(a)).length, a).toBeGreaterThanOrEqual(4);
  });

  it("CoinGecko is asked once for all four assets (its free tier is rate-limited)", async () => {
    let calls = 0;
    const inner = prices({ CoinGecko: 1, Coinbase: 1, Bitstamp: 1, Kraken: 1, Gemini: 1, Binance: 1, KuCoin: 1 });
    setRateFetcherForTests(async (url: string) => (url.includes("coingecko") && calls++, inner(url)));
    for (const a of ["BTC", "ETH", "BNB", "USDT"] as const) await quoteRate(a, { minSources: 2 });
    expect(calls).toBe(1);
  });

  it("fails closed when too few sources answer or they disagree", async () => {
    setRateFetcherForTests(prices({ CoinGecko: 64_000, Coinbase: null, Kraken: null }));
    await expect(quoteRate("BTC", { minSources: 2 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    setRateFetcherForTests(prices({ CoinGecko: 600, Binance: 600 * (1 + MAX_SPREAD * 3) }));
    await expect(quoteRate("BNB", { minSources: 2 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    setRateFetcherForTests(prices({ CoinGecko: 0.9, Coinbase: 0.9, Kraken: 0.9 })); // a de-pegged stablecoin
    await expect(quoteRate("USDT", { minSources: 2 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    setRateFetcherForTests(prices({ CoinGecko: 600, Binance: 601 }));
    expect((await quoteRate("BNB", { minSources: 2 })).usd).toBe("600.50000000");
  });
});

describe("reading payments from the blockchain", () => {
  const evm = (opts: { status?: string; to?: string; value?: bigint; logs?: object[]; block?: number; head?: number; ts?: number; missing?: boolean }) => async (_url: string, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    const block = opts.block ?? 100;
    if (method === "eth_getTransactionByHash") return json({ result: opts.missing ? null : { from: "0x1111111111111111111111111111111111111111", to: opts.to ?? USDT_BEP20_CONTRACT, value: hex(opts.value ?? BigInt(0)), blockNumber: hex(BigInt(block)) } });
    if (method === "eth_getTransactionReceipt") return json({ result: { status: opts.status ?? "0x1", blockNumber: hex(BigInt(block)), logs: opts.logs ?? [] } });
    if (method === "eth_blockNumber") return json({ result: hex(BigInt(opts.head ?? block + 19)) });
    if (method === "eth_getBlockByNumber") return json({ result: { timestamp: hex(BigInt(opts.ts ?? Math.floor(Date.now() / 1000))) } });
    return json({ error: { message: "unknown" } });
  };
  const usdtLog = (amount: bigint, to = OURS, contract = USDT_BEP20_CONTRACT) => ({ address: contract, topics: [TRANSFER_TOPIC, pad("0x1111111111111111111111111111111111111111"), pad(to)], data: hex(amount) });

  it("EVM token: sums USDT Transfer logs to our address and counts confirmations", async () => {
    setChainFetcherForTests(evm({ logs: [usdtLog(BigInt("25000000000000000000")), usdtLog(BigInt(5), "0x2222222222222222222222222222222222222222")] }));
    const o = await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_bep20, EVM_TX, OURS);
    expect(o).toMatchObject({ reachable: true, found: true, success: true, confirmations: 20, receivedBase: "25000000000000000000", otherAssetToAddress: false });
  });

  it("EVM: a different token or BNB sent where USDT was expected is 'wrong asset', not a payment", async () => {
    setChainFetcherForTests(evm({ logs: [usdtLog(BigInt(25), OURS, "0x3333333333333333333333333333333333333333")] }));
    const fake = await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_bep20, EVM_TX, OURS);
    expect(fake).toMatchObject({ receivedBase: "0", otherAssetToAddress: true });
    setChainFetcherForTests(evm({ to: OURS, value: BigInt(10) ** BigInt(18) }));
    const native = await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_bep20, EVM_TX, OURS);
    expect(native).toMatchObject({ receivedBase: "0", otherAssetToAddress: true });
    const asBnb = await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.bnb_bep20, EVM_TX, OURS);
    expect(asBnb).toMatchObject({ receivedBase: (BigInt(10) ** BigInt(18)).toString(), otherAssetToAddress: false });
  });

  it("EVM: failed and unknown transactions; an unreachable node is 'couldn't check', never 'not paid'", async () => {
    setChainFetcherForTests(evm({ status: "0x0", logs: [usdtLog(BigInt(1))] }));
    expect(await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_bep20, EVM_TX, OURS)).toMatchObject({ found: true, success: false, receivedBase: "0" });
    setChainFetcherForTests(evm({ missing: true }));
    expect(await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.eth, EVM_TX, OURS)).toMatchObject({ reachable: true, found: false });
    setChainFetcherForTests(async () => new Response("down", { status: 502 }));
    expect(await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.eth, EVM_TX, OURS)).toMatchObject({ reachable: false, found: false, error: "HTTP 502" });
  });

  it("TRON: reads TRC20 USDT from the solidified node", async () => {
    const to = tronHex20(TRON_OURS)!;
    setChainFetcherForTests(async (url: string) => {
      if (url.endsWith("/walletsolidity/gettransactioninfobyid"))
        return json({ id: PLAIN_TX, blockNumber: 1000, blockTimeStamp: Date.now(), receipt: { result: "SUCCESS" }, log: [{ address: "a614f803b6fd780986a42c78ec9c7f77e6ded13c", topics: [TRANSFER_TOPIC.slice(2), `${"0".repeat(24)}${"1".repeat(40)}`, `${"0".repeat(24)}${to}`], data: (BigInt(25_010_000)).toString(16).padStart(64, "0") }] });
      if (url.endsWith("/wallet/getnowblock")) return json({ block_header: { raw_data: { number: 1030 } } });
      return json({});
    });
    expect(await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_trc20, PLAIN_TX, TRON_OURS)).toMatchObject({ found: true, success: true, confirmations: 31, receivedBase: "25010000" });
  });

  it("TRON: a transaction that isn't solidified yet never has enough confirmations", async () => {
    setChainFetcherForTests(async (url: string) => {
      if (url.endsWith("/walletsolidity/gettransactioninfobyid")) return json({});
      if (url.endsWith("/wallet/gettransactioninfobyid")) return json({ id: PLAIN_TX, blockNumber: 1000, blockTimeStamp: Date.now(), receipt: { result: "SUCCESS" }, log: [] });
      if (url.endsWith("/wallet/getnowblock")) return json({ block_header: { raw_data: { number: 1100 } } });
      return json({});
    });
    const o = await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.usdt_trc20, PLAIN_TX, TRON_OURS);
    expect(o.confirmations).toBeLessThan(CRYPTO_OPTIONS.usdt_trc20.confirmations.min);
  });

  it("Bitcoin: sums outputs to our address (Esplora)", async () => {
    setChainFetcherForTests(async (url: string) => {
      if (url.endsWith(`/tx/${PLAIN_TX}`)) return json({ status: { confirmed: true, block_height: 800_000, block_time: Math.floor(Date.now() / 1000) }, vout: [{ scriptpubkey_address: BTC_OURS, value: 156_250 }, { scriptpubkey_address: "bc1qchange", value: 9_000 }], vin: [{ prevout: { scriptpubkey_address: "bc1qpayer" } }] });
      if (url.endsWith("/blocks/tip/height")) return new Response("800002");
      return new Response("Not found", { status: 404 });
    });
    expect(await observeTransaction(ENDPOINTS, CRYPTO_OPTIONS.btc, PLAIN_TX, BTC_OURS)).toMatchObject({ found: true, success: true, confirmations: 3, receivedBase: "156250", from: "bc1qpayer" });
  });
});

describe("assessing a payment against its quote", () => {
  const quotedAt = new Date(Date.now() - 10 * 60_000);
  const expected = { base: BigInt(25_000_000), decimals: 6, displayDecimals: 2, symbol: "USDT", confirmations: 20, quotedAt, quoteExpiresAt: new Date(quotedAt.getTime() + 30 * 60_000) };
  const obs = (o: Partial<ChainObservation>): ChainObservation => ({ chain: "tron", txid: PLAIN_TX, reachable: true, found: true, success: true, confirmations: 25, blockTime: new Date().toISOString(), blockNumber: 1, from: null, receivedBase: "25000000", otherAssetToAddress: false, source: "test", error: null, ...o });
  const codes = (o: Partial<ChainObservation>) => assessPayment(obs(o), expected).issues.map((i) => `${i.code}${i.blocking ? "!" : ""}`);

  it("an exact, confirmed payment made after the quote is verifiable", () => {
    expect(assessPayment(obs({}), expected)).toMatchObject({ verifiable: true, issues: [] });
    expect(codes({ receivedBase: "25100000" })).toEqual([]); // within the 0.5% rounding tolerance
  });

  it("blocks: unreachable, not found, failed, nothing to us, wrong asset, underpaid, too few confirmations, made before the quote", () => {
    expect(codes({ reachable: false, found: false, error: "x" })).toEqual(["unreachable!"]);
    expect(codes({ found: false })).toEqual(["not_found!"]);
    expect(codes({ success: false })).toEqual(["failed!"]);
    expect(codes({ receivedBase: "0" })).toEqual(["no_transfer!"]);
    expect(codes({ receivedBase: "0", otherAssetToAddress: true })).toEqual(["wrong_asset!"]);
    expect(codes({ receivedBase: "24990000" })).toEqual(["underpaid!"]);
    expect(codes({ confirmations: 3 })).toEqual(["confirmations!"]);
    expect(codes({ blockTime: new Date(quotedAt.getTime() - 60 * 60_000).toISOString() })).toEqual(["before_quote!"]);
  });

  it("needs acknowledgement (not blocking): overpaid, and paid after the quote expired", () => {
    expect(codes({ receivedBase: "30000000" })).toEqual(["overpaid"]);
    expect(codes({ blockTime: new Date(expected.quoteExpiresAt.getTime() + 60_000).toISOString() })).toEqual(["after_quote_expiry"]);
  });
});

describe("launch lock", () => {
  it("crypto payments are off by default, and the deploy preflight refuses them while launch locks are on", () => {
    const base = { APP_ENV: "test", NODE_ENV: "test", DATABASE_URL: "postgres://u:p@localhost/sv_test" };
    const off = envSchema.parse(base);
    expect(off.PAYMENTS_CRYPTO_ENABLED).toBe(false);
    expect(off.PAYMENTS_CRYPTO_BTC_API_URLS).toEqual(["https://mempool.space/api", "https://blockstream.info/api"]);
    const locks = { submissions: false, refunds: false, adjustments: false, financialOperations: false };
    expect(launchLockViolations(off, locks).some((v) => v.includes("PAYMENTS_CRYPTO"))).toBe(false);
    const on = envSchema.parse({ ...base, PAYMENTS_CRYPTO_ENABLED: "true" });
    expect(launchLockViolations(on, locks).join()).toMatch(/PAYMENTS_CRYPTO_ENABLED must stay false while the commerce lock is on/);
    // Only lifting the commerce lock (the signed-off launch) allows it; bank transfers stay refused either way.
    expect(launchLockViolations(on, locks, { commerceLock: false }).some((v) => v.includes("PAYMENTS_CRYPTO"))).toBe(false);
    const bank = envSchema.parse({ ...base, PAYMENTS_BANK_ENABLED: "true", PAYMENTS_BANK_ACCOUNT_NAME: "Test", PAYMENTS_BANK_NAME: "Bank", PAYMENTS_BANK_ACCOUNT: "TEST0000" });
    expect(launchLockViolations(bank, locks, { commerceLock: false }).join()).toMatch(/PAYMENTS_BANK_ENABLED/);
    expect(() => envSchema.parse({ ...base, PAYMENTS_CRYPTO_ETH_RPC_URLS: "http://insecure.example" })).toThrow();
    // Preview fixtures (fixed rates, fake chain) exist only for local development.
    expect(() => envSchema.parse({ ...base, PAYMENTS_CRYPTO_PREVIEW_FIXTURES: "true" })).toThrow(/local development previews only/);
    expect(envSchema.parse({ ...base, APP_ENV: "development", NODE_ENV: "development", PAYMENTS_CRYPTO_PREVIEW_FIXTURES: "true" }).PAYMENTS_CRYPTO_PREVIEW_FIXTURES).toBe(true);
  });

  it("LAUNCH-01: the app's commerce lock is on by default and must match deploy.conf", () => {
    const base = { APP_ENV: "test", NODE_ENV: "test", DATABASE_URL: "postgres://u:p@localhost/sv_test" };
    const locks = { submissions: false, refunds: false, adjustments: false, financialOperations: false };
    expect(envSchema.parse(base).COMMERCE_LOCK).toBe(true);
    const lifted = envSchema.parse({ ...base, COMMERCE_LOCK: "false" });
    expect(lifted.COMMERCE_LOCK).toBe(false);
    expect(launchLockViolations(lifted, locks, { commerceLock: true }).join()).toMatch(/COMMERCE_LOCK in the env file must stay true/);
    expect(launchLockViolations(lifted, locks, { commerceLock: false }).some((v) => v.includes("COMMERCE_LOCK"))).toBe(false);
    expect(() => envSchema.parse({ ...base, COMMERCE_LOCK: "off" })).toThrow();
  });
});
