# NOWPayments crypto gateway (PAY-NOWPAY-01)

Customers pay on NOWPayments' hosted checkout; their balance is credited automatically once NOWPayments confirms the
payment. The manual crypto method (Payments → wallets) keeps working beside it.

## How it works

1. **Add Funds → Crypto → "Pay $X with crypto".** Sociotix creates a deposit (`DEP-…`, method `nowpayments`) and a
   NOWPayments invoice for exactly that USD amount (fixed rate, fee paid by the customer), then opens the checkout.
2. **NOWPayments notifies** `POST /api/payments/webhooks/nowpayments` (IPN). The `x-nowpayments-sig` HMAC-SHA512
   signature must verify with `NOWPAYMENTS_IPN_SECRET`; Sociotix then **re-reads the payment from the NOWPayments
   API** and uses only that answer. The payment must be in USD, for the deposit's exact amount and order id.
3. **finished** → credited once (ledger `deposit_credit`, clearing account `processor_clearing:nowpayments`), and the
   customer is notified. Replays and out-of-order notifications change nothing.
4. **Waits for staff** (Payments → Deposits & reconciliation → *Approve and credit* or *Reject*): payments over
   `NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS` (default $500), partial payments, amount mismatches and payments after the
   24-hour expiry. One staff member with *Approve deposits* and a fresh re-authentication decides; refunds of
   rejected payments are made in the NOWPayments dashboard.
5. Unpaid checkouts can't be cancelled (they could still be paid); they expire after 24 hours.

## Activation

1. NOWPayments dashboard: confirm your business type is accepted; set payout wallets; enable only the coins you want;
   set fees to be paid by the customer.
2. Settings → Payments → API keys: generate an **API key**. Instant payment notifications: generate an **IPN secret**
   and set the IPN URL to `https://sociotix.com/api/payments/webhooks/nowpayments`.
3. On the server, `sudoedit /etc/sociotix/sociotix.env`:
   ```
   NOWPAYMENTS_API_KEY=…
   NOWPAYMENTS_IPN_SECRET=…
   NOWPAYMENTS_SANDBOX=false
   ```
   then `sudo deploy-sociotix --force`. Never paste these values anywhere else.
4. Admin → Payments → **NOWPayments** switch → ON (Payments: Manage, re-authentication; audited).
5. Make one small real payment and check it's credited.

Turning the switch OFF hides it from customers immediately; checkouts already started are still credited when paid.
The deploy preflight refuses `NOWPAYMENTS_API_KEY` while the commerce lock is on, and `NOWPAYMENTS_SANDBOX=true` in
production. Local testing: sandbox keys in `.env.local` with `NOWPAYMENTS_SANDBOX=true` (account-sandbox.nowpayments.io).
