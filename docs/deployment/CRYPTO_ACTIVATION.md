# Crypto payments and ordering: production activation (PAY-CRYPTO-02, LAUNCH-01)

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
| 6. Services approved (all six checks) in Launch controls | Owner and staff action; the screen exists (LAUNCH-01) |
| 7. Commerce lock lifted, crypto switched on, services activated, checkout opened | Waits for 2–6 |
| 8. Live dry run, one small payment per network | Waits for 7 |

## Stage 0: deploy the code (no activation)

Run this after the review is approved. Everything stays off: every wallet is disabled and unconfirmed, checkout is closed, and `PAYMENTS_CRYPTO_ENABLED=false`.

```bash
sudo deploy-sociotix 2>&1 | tail -8
sudo sociotix-run npm run -s ops:preflight -- --db --commerce-lock   # must pass
```

- **Migration `0028_crypto_payments`:** adds the crypto tables, triggers, and two ledger entry kinds (`crypto_hold`, `crypto_hold_release`). It is additive.
- **Migration `0029_launch_controls`:** Launch controls (activation, launch events, two-person requests).
- **Migration `0030_digital_purchases`:** paid digital products can be bought (DIGITAL-PURCHASE-01): the `digital_product_purchases` table (append-only), the `digital_sale` ledger kind, the `revenue:digital` account, and product payments on `crypto_payments`. Additive. Rollback `drizzle/rollback/0030_digital_purchases.down.sql` refuses once any product has been sold.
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

## Stage 6: service approvals (Launch controls)

Admin → **Launch Controls** → Services. For each service you'll sell, open it and record the six approvals. Each needs written evidence, and your name and the time are recorded.

| Approval | Who can record it |
|---|---|
| Platform policy review, Fulfilment tested, Technical readiness | Services: Manage |
| Supplier verified | Providers: Manage |
| Payment accepted | Payments: Manage |
| Legal review | Owner only |

- At least **two different people** must record the six approvals, or the service can't be activated.
- Approvals can be recorded while the commerce lock is still on. Activation can't.
- Revoking an approval stops the service selling immediately.
- Changing a service's price or limits, or hiding, drafting or archiving it, also stops it selling until the owner activates it again.

Also in Launch Controls → Financial readiness, the owner records two sign-offs with evidence:
- **Legal and tax review** (Stage 4);
- **Financial controls** (Stage 5).

## Stage 7: switch on (only after 2–6 are signed off)

1. **On the server**, as part of the signed launch in `RELEASE_CHECKLIST.md`:
   ```bash
   sudoedit /etc/sociotix/deploy.conf      # COMMERCE_LOCK=false
   sudoedit /etc/sociotix/sociotix.env     # COMMERCE_LOCK=false and PAYMENTS_CRYPTO_ENABLED=true; leave PAYMENTS_BANK_ENABLED=false
   sudo deploy-sociotix --force 2>&1 | tail -8
   ```
   - Both `COMMERCE_LOCK` values must change together. The preflight refuses an env file that lifts the lock while deploy.conf keeps it.
   - It also refuses crypto while the lock is on, and bank transfers always.
2. **Wallets.** In Admin → Crypto payments → Receiving wallets, click **Enable this wallet** for each wallet. This works only when the wallet is confirmed by a second person and its ownership is verified.
3. **Services.** In Launch Controls → Services, the owner opens each fully approved service and clicks **Activate**.
4. **Checkout.** In Launch Controls, the owner clicks **Request opening**. This works only when the blockers list is empty.
   - A second staff member with Settings: Manage (for example an Administrator) clicks **Approve**.
   - Checkout opens at that moment, after every blocker is checked again.
5. **Check:**
   - Add Funds → Crypto shows the enabled wallets;
   - New Order shows **Pay with crypto** for the active services.

**Stopping things (always one step, no second person):**
- **Close checkout:** Launch Controls → Ordering & checkout → **Close now** (owner or Settings: Manage).
- **Suspend crypto immediately, without a redeploy:** Launch Controls → **Emergency suspend** (Payments: Manage). Resuming needs the owner's request plus approval by a different person with Approve deposits.
- **Suspend one service:** open the service → **Suspend**.
- **Switch crypto off entirely:** `PAYMENTS_CRYPTO_ENABLED=false`, then redeploy.

Payments already in progress can still be reviewed, rejected or held while crypto is suspended or off. Nothing new can be quoted or credited.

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

## Digital products (DIGITAL-PURCHASE-01)

A published, released product with a price can be bought once checkout is open (the same switch as ordering):

- **Balance:** charged at once (`digital_sale` entry: wallet → `revenue:digital`); the product appears in My Digital Products and its files and links unlock.
- **Crypto:** the product page's *Pay with crypto* quotes the exact price. After review 1 and a second person's approval, the balance is credited and the product bought in the same transaction. If the price changed or the product was withdrawn, the money stays in the balance and the customer is told.
- One purchase per customer and product; reconciliation checks purchases = wallet charges = digital revenue (`digital_sales_mismatch`).
