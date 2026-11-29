# PAY-CRYPTO-01: Manual cryptocurrency payments

**Status:** built and tested. **Off in production:** `PAYMENTS_CRYPTO_ENABLED=false`, all five wallets disabled and unconfirmed, checkout closed. Nothing can be paid or charged until the go-live steps in §8 are signed off.

## 1. What it does

Customers can pay with exactly five options, each a single asset on a single network, sent to a Sociotix-controlled wallet:

| Option | Network | Receiving wallet (validated) | Confirmations (default) |
|---|---|---|---|
| USDT | BNB Smart Chain (BEP20), contract `0x55d3…7955` | `0x2f94B75535EFf533378C90f8dDA29Cf10208b174` | 15 |
| USDT | TRON (TRC20), contract `TR7NHq…jLj6t` | `TGrtArvSNS6SP3ZRyAERJ4FbXR8QqQGXiJ` | 20 (solidified) |
| BTC | Bitcoin | `1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpF` | 2 |
| ETH | Ethereum mainnet | `0x2f94B75535EFf533378C90f8dDA29Cf10208b174` | 12 |
| BNB | BNB Smart Chain (BEP20) | `0x2f94B75535EFf533378C90f8dDA29Cf10208b174` | 15 |

**Address validation:** every address passed its checksum:
- the EVM address is valid hex (it's all lower-case, so it carries no EIP-55 checksum; its checksummed display form is shown above);
- TRON is Base58Check with the 0x41 prefix;
- BTC is Base58Check P2PKH.

The brief's truncated USDT BEP20 address was replaced with the full EVM address, as instructed. No other coin or network can exist: there's a database CHECK on the five ids.

No payment gateway is involved. The blockchain is read through public, read-only endpoints (JSON-RPC, TronGrid, Esplora), and no keys are ever held.

## 2. Customer flow

1. **Choose what to pay for.** Either:
   - **New Order → Review → Pay with crypto**, which sends the service, quantity, link and details; or
   - **Add Funds → Crypto**, which tops up the wallet.
2. **Quote.** The server re-validates the order with the same rules as a wallet order: checkout open, all six gates, limits and the service form. It then fixes the USD total.
   - It fetches the rate from independent sources (CoinGecko, Coinbase, Kraken, and Binance for BNB). At least two must agree within 1.5%, and the median is used. If they don't agree, no quote is issued.
   - It freezes the rate, its sources, the exact crypto amount (rounded **up** to the shown precision), the receiving address and the order, with a 30-minute rate hold and a 24-hour submit window.
3. **Pay.** The customer sees:
   - the exact amount and the address, with copy buttons and the address grouped for comparison;
   - a scannable QR code (BIP-21 with the amount for BTC; the address only for others, because token-URI support varies by wallet);
   - a live countdown;
   - a prominent network warning;
   - a "we never ask for your seed phrase" notice.
4. **Proof.** The customer submits the transaction hash and a screenshot (JPEG, PNG or WebP of at most 5 MB, checked by its bytes). The screenshot is stored privately in the database.
5. **Status.** The customer sees *Pending verification*, then *Approved* or *Rejected* with the reason. They also get an in-app notification. Unfinished payments can be resumed from Add Funds → Crypto payments.

## 3. Staff flow (Admin → Payments → Crypto payments)

**Verification queue:** submitted payments, oldest first. Each one shows:
- the customer, the linked order, the frozen quote and its rate sources;
- the receiving address and the TXID, with explorer links, plus a wrong-network lookup (BscScan ↔ Etherscan);
- the screenshot;
- any duplicate claims of the same hash and any reused screenshots;
- the latest blockchain check.

**Review 1 of 2 (record):**
1. The server runs a fresh blockchain check. It verifies the receiving address, network, token contract, amount, success, confirmations, and that the payment was made after the quote.
2. The reviewer confirms they've looked at the screenshot. A screenshot alone is never enough.
3. The transaction is recorded as this deposit's payment reference. Nothing is credited at this step.

**Review 2 of 2 (approve):**
1. A **different** staff member re-checks the chain and approves.
2. In **one database transaction**, the wallet is credited (a `deposit_credit` entry, exactly once). For an order payment, the order is placed and charged from that credit and enters the normal review queue (`pending_review`).
3. If the order can no longer be placed (the price changed, the service was paused, or checkout closed), the money stays in the customer's balance and they're told why.

**Rejection:** the reason is shown to the customer. After review 1, only a different person can reject.

**Every action requires:**
- the **Approve deposits** permission;
- a **fresh re-authentication** (password plus authenticator, valid for 10 minutes);
- an entry in the audit log.

**Receiving wallets (the five cards):**
- **Change address** needs Security settings and re-authentication. The checksum is validated, and the wallet switches off automatically.
- **Confirm address** needs Approve deposits and a **different person**, who must paste the address from the wallet itself.
- **Verify ownership** needs Security settings. It records an attestation and evidence (a signed message, an outgoing test transfer or a custody statement), and text that looks like a key or seed phrase is refused.
- **Limits, confirmations and enable** need Payments: Manage. Confirmation counts are bounded per network.

## 4. Security and money safeguards

| Risk | Control |
|---|---|
| Fake or edited screenshot | Never evidence. The on-chain check is mandatory in both reviews, and duplicate screenshots are flagged. |
| Duplicate TXID or reuse of an old payment | A hash can be recorded on only **one** deposit ever (unique `(processor, processor_ref)`). It can only be recorded against the customer's own submitted hash (trigger SV015). Hashes already recorded are refused at submission, as are a customer's own re-submissions. A transaction mined before the quote is blocked. Another customer copying a pending hash is flagged to reviewers and can't be credited. |
| Double credit or double charge | One `deposit_credit` per deposit (idempotency key, row lock, SV010 state machine). The order is placed with a per-deposit idempotency key. Concurrent approvals are tested: one credit, one order. |
| Wrong network, token or recipient | The check confirms the chain, the official USDT contract and the receiving address. A different token or coin is reported as "wrong asset" and blocked. |
| Underpayment | Blocked: it can't be credited. Reject it and resolve with the customer (refunds stay off). |
| Overpayment | Needs an explicit acknowledgement. Only the quoted amount is credited, and the excess is flagged for manual handling. |
| Expired quote | A payment after expiry needs an explicit acknowledgement. Unsubmitted quotes expire; submitted ones never expire. |
| Too few confirmations or pending | Blocked until confirmed. TRON requires solidified blocks. |
| Address swap by one insider | Two people. A changed address switches off and must be confirmed by someone else and re-verified (trigger). Every change is audited. |
| Screenshot privacy | Kept in the database, never public. Served only to the owner and to staff with Payments: View, with `no-store`, `nosniff` and a sandboxed CSP. |
| Keys or seed phrases | Never collected. Customer and staff copy warns against them, and ownership evidence that looks like one is refused. |
| Chain node down | Reported as "couldn't check", never as "not paid". Multiple endpoints are tried in order. |

**Database (migration `0028_crypto_payments`, rollback included):**
- New tables `crypto_payment_options`, `crypto_payments` and `payment_evidence_files`.
- A CHECK that crypto deposits use a chain clearing account.
- Triggers:
  - a changed address resets the option;
  - quotes and submitted proof are immutable;
  - the order outcome is final;
  - evidence is append-only;
  - crypto deposits verify only against their own TXID.

## 5. Ledger

A crypto deposit is a normal deposit (USD cents, method `crypto`) with a per-chain clearing account: `processor_clearing:crypto_tron`, `_bsc`, `_ethereum` or `_bitcoin`.
- **Approval** posts `deposit_credit` (clearing → wallet).
- **An order payment** then posts `order_debit` (wallet → orders in progress).

Revenue recognition is unchanged (decision D5). Reconciliation passes in the tests.

## 6. Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PAYMENTS_CRYPTO_ENABLED` | `false` | Master switch. The deploy preflight **refuses** `true` while the commerce lock is on (`COMMERCE_LOCK=true`, the default); only the signed-off launch lifts it. Bank transfers stay refused regardless. |
| `PAYMENTS_CRYPTO_PREVIEW_FIXTURES` | `false` | Local QA only (fixed rates, fixture chain). Refused unless `APP_ENV=development`, and by the preflight. |
| `PAYMENTS_CRYPTO_QUOTE_MINUTES` | 30 | Rate hold |
| `PAYMENTS_CRYPTO_SUBMIT_HOURS` | 24 | Time to submit proof |
| `PAYMENTS_CRYPTO_MIN_RATE_SOURCES` | 2 | Sources that must agree |
| `PAYMENTS_CRYPTO_{ETH,BSC}_RPC_URLS`, `…_TRON_API_URLS`, `…_BTC_API_URLS` | public nodes | Read-only endpoints, https only |

## 7. Tests

- **Unit (`tests/unit/crypto-payments.test.ts`):**
  - checksums for all five addresses, plus EIP-55, Bech32 and Bech32m vectors, and one-character corruptions;
  - amount rounding;
  - TXID normalisation;
  - rate median, outages, disagreement and de-peg;
  - chain parsing (EVM token and native, TRON solidified and unsolidified, Bitcoin outputs, failed transactions, unreachable nodes);
  - every assessment issue;
  - the preflight lock.
- **Integration (`tests/integration/crypto-payments.test.ts`):** 23 tests against isolated PostgreSQL, covering the full payment-to-order lifecycle:
  - off by default;
  - two-person wallet confirmation and the address-change reset;
  - quotes and idempotency;
  - proof once only;
  - edits refused by the database;
  - expiry;
  - screenshot access control;
  - routes, including re-authentication and permission checks;
  - same-person approval refused;
  - concurrent approvals and concurrent first reviews;
  - TXID reuse, both cross-customer and same-customer;
  - blocking issues;
  - overpaid and late payments with acknowledgement;
  - rejection;
  - order placed atomically;
  - order not placeable → credited to the balance;
  - rejected order payment.
- **Migration test:** applies 0028, rolls it back and re-applies it.

## 7a. Final QA (financial and UI)

### Held funds: nothing received is kept silently

Crypto that reaches a Sociotix wallet but isn't credited exactly is recorded in `crypto_held_funds` as money owed. That covers:

| Case | Recorded as | Value |
|---|---|---|
| Overpayment | the excess, when the payment is approved | Quoted rate, posted to the ledger |
| Underpayment | everything received, when the payment is rejected | Quoted rate, posted to the ledger |
| Late payment declined at the old rate | everything received | Quoted rate, posted to the ledger |
| Wrong coin or token | the transfer itself | None, so it can only be returned |
| A transfer with no matching payment (e.g. USDT sent on Ethereum to the shared EVM address) | the transfer, after staff record it under Held funds → Record a transfer and the blockchain check confirms it | A fresh multi-source rate |

How held funds are protected:
- **Ledger:** valued items post `crypto_hold`: chain clearing account → `crypto_held:<chain>`, a liability that can't go below zero.
- **Resolution:** a different staff member, with Approve deposits and re-authentication, resolves each item. Either it's **credited to the customer's balance**, or it's **returned on-chain**, with the return transaction recorded. Both post `crypto_hold_release` exactly once. There's no write-off.
- **Rejection:** rejecting a submitted payment always runs a fresh blockchain check first. It's refused while the chain is unreachable, so funds can't go unrecorded.
- **Database:** what arrived and its value can't change, resolved items are final, and nothing is deleted (trigger SV015).
- **Reconciliation:** every open item is reported (`crypto_funds_held`), and the held liability must equal the open items exactly (`crypto_held_mismatch`).
- **Customer view:** the customer sees "Funds we're holding for you" on the payment, and is notified when it's credited or returned.
- **Dust:** sub-cent rounding dust isn't recorded.

### Exchange rates, checked live (read-only)

- **Before:** Kraken and OKX don't respond from the test network, and CoinGecko's free tier rate-limits. With only two sources, BNB and USDT quotes were correctly **refused**.
- **Sources now:**

  | Coin | Sources |
  |---|---|
  | BTC, ETH | CoinGecko, Coinbase, Kraken, Bitstamp, Gemini |
  | USDT | CoinGecko, Coinbase, Kraken, Bitstamp |
  | BNB | CoinGecko, Coinbase, Binance, KuCoin |

  CoinGecko is asked once per minute for all four coins. Each coin has at least four sources.
- **Live result:** BTC, ETH, BNB and USDT each quoted from 3–4 sources that agreed within 1.5%. Quotes still fail closed with fewer than 2 agreeing sources, or if USDT is more than 3% off its peg.

### Blockchain validation against real transactions (read-only)

| Check | Result |
|---|---|
| A real USDT BEP20 transfer | Amount matched the transfer calldata exactly. The same transaction read for a different address reads 0. |
| A real BNB native transfer | Value matched. Read as USDT, it's reported as **wrong coin**. |
| A real ETH transfer | Value matched. The same hash isn't found on BNB Smart Chain (wrong network detected). |
| A real USDT TRC20 transfer (solidified block) | Amount matched the calldata. Reading it for a different address reads 0. |
| A real BTC transaction | Outputs to the address matched. |

**Receiving addresses:** all five pass their checksums. The shared EVM address has on-chain history on Ethereum and BNB Smart Chain, the TRON address is activated, and the BTC address has history. This confirms they are real wallets in use. It does **not** prove Sociotix controls them; that's go-live step 1.

### UI QA

Run with `npm run dev:crypto-preview -- --serve`, an isolated database with fixture rates and chain data on http://localhost:3002. It was checked in a real browser (Edge) on desktop and mobile, in light and dark modes, with no console errors. Screens covered:
- Add Funds → Crypto;
- the coin and network choice (official CC0 coin marks, with chain badges for tokens);
- the quote (QR, exact amount, grouped address, copy buttons, countdown, network warning);
- proof validation;
- approved and rejected statuses with held funds;
- New Order → Pay with crypto (also the sticky mobile action);
- the admin queue, the review panel with the blockchain check, Held funds and Receiving wallets.

**Fixed during QA:**
- Admin tabs overflowed on mobile.
- The New Order crypto panel was cramped on mobile.
- The order total showed "—" before the quote.
- A resumed order payment was titled as "Add funds".
- Stablecoin amounts showed without cents ("75" now reads "75.00").
- Checkout errors were hidden below the fold on phones.
- Preview customers saw the onboarding popup, which caused a hydration warning.

## 8. Go-live checklist (owner)

The full, step-by-step activation is in `docs/deployment/CRYPTO_ACTIVATION.md` (PAY-CRYPTO-02).

Crypto payments stay off until **every** item below is done and signed off.

1. **Wallet ownership.** For each of the five wallets, prove control by signing a message or sending a small outgoing transfer. Record it in **Verify ownership**.
2. **Second person.** Invite a second staff member with Approve deposits and MFA. They confirm each address against the wallet itself.
3. **Financial controls.**
   - Agree the limits and confirmation counts.
   - Decide how to handle overpayment excess and underpayments (refunds are still off).
   - Decide who reviews daily.
4. **Legal.** Get legal and tax review of accepting crypto in your jurisdiction (decision D15), update the Terms and Refund policy, and confirm sanctions screening and KYC obligations.
5. **Commerce.**
   - Open checkout and the six gates for the services you'll sell.
   - Lift the commerce lock as part of the signed release.
   - Set `PAYMENTS_CRYPTO_ENABLED=true`.
   - Enable each wallet.
6. **Dry run.** Make one small real payment per network end to end, and reconcile it.

## 9. Known limitations

- **Contract-routed transfers:** payments sent through a smart contract (some exchange withdrawals of native ETH or BNB) may show "no transfer to the address". The reviewer confirms these on the explorer and rejects or escalates them. Token payments (USDT) are read from logs and are unaffected.
- **Screenshot metadata:** screenshots are stored as uploaded (validated, never re-encoded), so EXIF metadata is kept. They are visible to Payments staff only.
- **Coin marks:** the coin icons are simplified marks drawn in each coin's brand colour, not the official logo artwork files.
- **Exchange rate risk:** a customer who pays after the quote expires is handled by acknowledgement. There's no automatic re-quote.
