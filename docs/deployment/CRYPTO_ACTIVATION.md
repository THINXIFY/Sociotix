# Crypto payments: production activation (PAY-CRYPTO-02)

**Who this is for:** the owner and the staff who will operate crypto payments.

**What you get:** crypto payments to Sociotix's own five wallets (USDT BEP20, USDT TRC20, BTC, ETH, BNB), verified on the blockchain by two people. Bank transfer, card, PayPal and payment gateways stay off.

**Rule:** do the stages in order. **Stop at any "Blocker" that isn't cleared.** Nothing here is safe to skip: each stage is what makes accepting real money safe.

## Current status (2026-11-29)

| Stage | Status |
|---|---|
| 0. Code and migration deployed | Ready: commit on `main`, not deployed |
| 1. Addresses verified (exact values) | ✅ Checksums valid; on-chain history found |
| 2. Wallet ownership proven | ⛔ **Blocker:** owner action |
| 3. Second staff member confirms the addresses | ⛔ **Blocker:** needs a second staff account with MFA |
| 4. Legal and tax review | ⛔ **Blocker:** owner / adviser |
| 5. Financial controls agreed | ⛔ **Blocker:** owner decision |
| 6. Services approved (all six checks) and checkout opened | ⛔ **Blocker:** no audited admin screen yet for four of the six checks or for the checkout switch |
| 7. Commerce lock lifted, crypto switched on | Waits for 2–6 |
| 8. Live dry run, one small payment per network | Waits for 7 |

## Stage 0: deploy the code (no activation)

Run this after the review is approved. Everything stays off: every wallet is disabled and unconfirmed, checkout is closed, and `PAYMENTS_CRYPTO_ENABLED=false`.

```bash
sudo deploy-sociotix 2>&1 | tail -8
sudo sociotix-run npm run -s ops:preflight -- --db --commerce-lock   # must pass
```

- **Migration `0028_crypto_payments`:** adds the crypto tables, triggers, and two ledger entry kinds (`crypto_hold`, `crypto_hold_release`). It is additive.
- **Seeding:** seeds the five receiving wallets, switched off.
- **Rollback:** `drizzle/rollback/0028_crypto_payments.down.sql`. Run it only after a snapshot, and only before any crypto payment exists.
- **Check:** Admin → Payments → **Crypto payments** opens and shows *Switched off*, with five wallets marked *Off*.

## Stage 1: exact addresses (done)

| Option | Address |
|---|---|
| USDT BEP20, ETH, BNB | `0x2f94B75535EFf533378C90f8dDA29Cf10208b174` (shared EVM address) |
| USDT TRC20 | `TGrtArvSNS6SP3ZRyAERJ4FbXR8QqQGXiJ` |
| BTC | `1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpF` |

The EVM address is all lower-case in the brief, so it has no built-in typo checksum. **Compare it character by character with your wallet app.**

## Stage 2: prove wallet ownership (owner)

1. For each wallet, either:
   - **sign a message** in the wallet app (for example *"Sociotix ownership 2026-11-29"*), or
   - **send a small outgoing transfer** from the wallet (about $1).
2. In Admin → Crypto payments → Receiving wallets → **Verify ownership**, record what you did:
   - the message text and where you verified the signature; or
   - the hash of the outgoing transfer.
3. **Never paste a private key, seed phrase or recovery phrase anywhere.** The system refuses text that looks like one.

Why it's needed: the addresses have on-chain history, but that alone doesn't prove Sociotix controls them.

## Stage 3: second person (two-person control)

1. Invite a second staff member, for example with the Finance role (it has Approve deposits). They enable MFA.
2. They open each wallet card → **Confirm address**. They paste the address **from the wallet itself**, not from this page. It must match exactly.
3. The person who set an address can never confirm it.
4. The same rule applies to every payment: one person records it, and a different person approves it.

Without a second staff member, no payment can ever be approved. That's intentional.

## Stage 4: legal and tax (owner and adviser)

- [ ] Accepting crypto as payment is permitted for your business and jurisdiction (decision D15).
- [ ] Tax and accounting treatment is agreed. Crypto is credited at the quoted USD rate, and the ledger records USD.
- [ ] Sanctions screening and KYC thresholds are decided: when to ask for ID, and which addresses or countries to refuse.
- [ ] The Terms and Refund policy describe:
  - crypto payments;
  - network-fee responsibility;
  - wrong-network transfers;
  - how over- and underpayments are returned or credited;
  - the quote expiry.
- [ ] The Privacy policy covers payment screenshots, which are stored privately and seen only by the payments team.

## Stage 5: financial controls (owner)

- [ ] Limits per wallet. The defaults are $5–$5,000, and $10 minimum for BTC and ETH.
- [ ] Confirmations. The defaults are BSC 15, TRON 20 (solidified), BTC 2 and ETH 12.
- [ ] Who reviews the queue, and how often (at least daily).
- [ ] The held-funds policy: when to return funds versus credit them, the return-address procedure, and the turnaround.
- [ ] Reconciliation: run the Payments reconciliation daily. Every open held item appears there until it's resolved.
- [ ] Refunds of credited balances remain **off** (refunds are a separate decision). Crypto that wasn't credited is always handled through Held funds.

## Stage 6: services and checkout (Blocker: needs a screen)

- **What's needed:** customers can pay only for services with all six checks recorded (policy, supplier, fulfilment, payment, legal, technical), and only while checkout is open.
- **What's missing:** Services & Pricing can record two of the six today (fulfilment and policy). There's no admin screen for the other four, or for the checkout switch.
- **Don't edit the database to get around this.** Doing so bypasses the audit trail.
- **What's still to build:** a **Launch controls** page, owner-only with re-authentication and audit, to:
  - record the remaining four checks per service;
  - open and close checkout.

Until that page exists, crypto **wallet top-ups** can work after Stage 7, but **order payments can't**.

## Stage 7: switch on (only after 2–6 are signed off)

1. On the server, as part of the signed launch in `RELEASE_CHECKLIST.md`:
   - set `COMMERCE_LOCK=false` in `/etc/sociotix/deploy.conf`;
   - set `PAYMENTS_CRYPTO_ENABLED=true` in `/etc/sociotix/sociotix.env`;
   - leave `PAYMENTS_BANK_ENABLED=false`.
   The preflight refuses crypto while the commerce lock is on, and refuses bank transfers always.
2. Redeploy, which also runs the preflight:
   ```bash
   sudo deploy-sociotix --force 2>&1 | tail -8
   ```
3. In Admin → Receiving wallets → **Limits & availability**, click **Enable this wallet** for each wallet. This works only when the wallet is confirmed and its ownership is verified.
4. Check that Add Funds → Crypto shows the enabled wallets.

To switch everything off again at any time, use either:
- **Switch off** on a wallet card; or
- `PAYMENTS_CRYPTO_ENABLED=false`, then redeploy.

Payments already in progress can still be reviewed, rejected or held, but nothing new can be created or credited while it's off.

## Stage 8: live dry run

For **each** network, make one small real payment (about $5–10) from a separate wallet:

1. Get a quote, pay exactly, and submit the TXID and a screenshot.
2. Reviewer A checks the blockchain and records the payment. Reviewer B re-checks and approves.
3. The wallet balance rises by exactly the quote, and the customer gets a notification.
4. Repeat with a deliberate **overpayment** on one network. The excess appears under Held funds; a different person credits or returns it.
5. Run reconciliation. The only items listed should be the held funds you're about to resolve.

Record the results in `MONITORING_RECOVERY.md`, alongside the restore drill.

## Local rehearsal (any time, no real money)

```bash
npm run dev:crypto-preview          # builds an isolated preview database with fixture rates and chain data
npm run dev:crypto-preview -- --serve   # http://localhost:3002 (session tokens in .local/crypto-preview/sessions.json)
```
