# Referral benefits: draft program and activation path (REF-03)

**Status: DRAFT, locked.** Nothing here gives a customer a discount, credit or payment.

## The proposed program (draft version 1)

| | Friend discount | Referrer service credit |
|---|---|---|
| Who | The referred friend | The customer who referred |
| Amount | 5% of the first eligible paid purchase | 10% of that order's contribution profit |
| Cap | $2 | $5 per referred customer |
| When | At checkout of the first paid purchase | After paid fulfilment, refund checks and a 14-day hold |
| Limits | Once per referred customer; never with another promotion | Once per referred customer; expires after 12 months; non-cash only |
| Never | — | Withdrawals, transfers, cash conversion or commissions |

**Contribution profit** = order total − discounts − refunds − fulfilment cost − fees. All amounts are whole cents,
and results round down.

**Missing data blocks it.** If any input is unknown, nothing is proposed. That includes the fulfilment cost (the
supplier's cost is optional today) and payment fees, which aren't recorded anywhere yet.

## What exists now

- **Rules:** `referral_benefit_rules` holds versioned drafts. A change saves a new version and keeps the old one,
  and every assessment keeps a snapshot of the exact rule it used. Version 1 leaves the minimum order, margin floor
  and eligible services undecided (null), so nothing can qualify.
- **Assessments:** `assessOrder()` records what a draft would propose for an order, or why it's blocked. Possible
  reasons:
  - referral not qualified, or an account suspended;
  - not the first purchase;
  - service not eligible;
  - refunded;
  - stacking with another promotion;
  - missing data, no profit, or below the margin floor;
  - no budget, or budget exhausted.

  It's idempotent: there is one record per benefit per referred customer, under a per-referral lock.
  `reverseOrderBenefits()` reverses pending records on refunds.
- **Not wired in:** neither function is called from the order flow, and no API runs them.
- **Admin (Referrals → Rewards → Benefits):** staff can see the drafts and their versions, revise a draft, run a
  preview calculator, set a program budget (re-authentication required), and use the review queue (hold or block
  only).

## Locks (all must be lifted on purpose)

1. **No active rule state.** `referral_benefit_rules.status` can only be `draft` or `retired`.
2. **No payouts.** The trigger `sv_referral_benefit_locked` refuses `approved`, `available` and `used`
   assessments (SV014).
3. **No approve path.** The server refuses "approve" (409).
4. **No money links.** No benefit table has a ledger, wallet, payment or discount-code column.
5. **No automatic processing.** No order hook, job or API runs `assessOrder()`.
6. **Existing locks unchanged.** The REF-02 locks stay: only badges can be live, and redemption is blocked.
   Wallet, ledger and order safeguards are untouched.

## Activation path (separate, reviewed change; not started)

1. **Approvals.** Final terms and legal review; real service costs and margin floors; minimum order; eligible
   services; currency; total and monthly budgets; who can approve each benefit.
2. **Finance inputs.** Record per-order payment fees and verified fulfilment cost, so contribution profit can be
   computed from data rather than guessed.
3. **Accounting design.** A liability account for unredeemed credit; journal postings for issue, use, expiry and
   reversal; discount entries at checkout; daily reconciliation against assessments.
4. **Migration (reviewed).** Add the `active` rule status, lift `sv_referral_benefit_locked` for approved and
   available, add ledger and discount links, and add a time boundary so only orders placed after activation qualify
   (no retroactive grants).
5. **Wiring.** Call `assessOrder()` on first-order completion and `reverseOrderBenefits()` on refunds and
   cancellations; apply the friend discount at checkout; add the credit balance and its use at checkout.
6. **Rollout.** Staging dry run with reconciliation, then production behind the approval above.

Until all of this is done and reviewed, the program stays a draft.
