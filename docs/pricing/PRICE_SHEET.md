# Sociotix service prices (draft, not yet orderable)

Published prices per 1,000 as of 2026-11-28. Source of truth: the price versions in the database (admin → Services & Pricing); this file is a record.

- **Market-based:** competitor panels' higher-quality (refill) rate +25%, then +30% (owner request); prices that were under $1 then +300% (×4, owner request 2026-11-28).
- **Provisional:** no public competitor price; benchmarked from a comparable service (same type, our verified rate, adjusted by retail ratios where available) +25%, then +30%, and ×4 if it was under $1. **Confirm with supplier quotes before any service opens for ordering.**
- Costs stored with each price are estimates (the competitor reference), not supplier quotes.
- Checkout, live ordering and provider submissions stay disabled: no service passes its launch checks yet.
- **How totals are charged:** price per 1,000 × quantity, calculated exactly in whole numbers and rounded once to the nearest cent (half a cent rounds up). The marketplace pop-up and its cost calculator, the order page and the actual charge all use this one calculation (`src/lib/money.ts`). Example: $3.48 × 1,001 = $3.48348, charged $3.48.
- **Every minimum order costs at least 1¢.** Admin refuses a minimum that would total less than a cent and names the lowest allowed. X Post Views and X Video Views were raised from 100 to 1,000 (SMM-E2E-02, defect D1; price unchanged): 100 at $0.04 per 1,000 came to $0.004, which can't be charged. Audit 2026-11-28: no priced service has a zero-value minimum. The smallest minimum order is now 1¢ (100 views at $0.084).
- Price changes and limit changes create new price versions. Earlier versions and every placed order keep their original price and limits.
- Campaign services (advertising, promotion, SEO, messaging, community, music) are quoted per campaign and have no per-1,000 price.

| Platform | Service | Price / 1,000 | Order range | Status |
|---|---|---|---|---|
| Facebook | Facebook Page Followers | $1.00 | 100–100,000 | **Provisional** |
| Facebook | Facebook Page Likes | $1.00 | 100–100,000 | **Provisional** |
| Facebook | Facebook Post Comments | $14.63 | 10–10,000 | **Provisional** |
| Facebook | Facebook Post Likes | $3.48 | 100–100,000 | **Provisional** |
| Facebook | Facebook Post Reactions | $3.48 | 100–100,000 | **Provisional** |
| Facebook | Facebook Post Shares | $3.48 | 100–100,000 | **Provisional** |
| Facebook | Facebook Reels Engagement | $3.48 | 100–100,000 | **Provisional** |
| Facebook | Facebook Reels Views | $0.084 | 100–1,000,000 | **Provisional** |
| Facebook | Facebook Video Views | $0.084 | 100–1,000,000 | **Provisional** |
| Instagram | Instagram Comments | $14.63 | 10–10,000 | **Provisional** |
| Instagram | Instagram Followers | $6.25 | 100–100,000 | Market-based |
| Instagram | Instagram Post Likes | $3.48 | 100–100,000 | Market-based |
| Instagram | Instagram Reels Likes | $3.48 | 100–100,000 | Market-based |
| Instagram | Instagram Reels Views | $0.084 | 100–1,000,000 | Market-based |
| Instagram | Instagram Saves | $0.39 | 100–100,000 | **Provisional** |
| Instagram | Instagram Shares | $3.48 | 100–100,000 | **Provisional** |
| Instagram | Instagram Story Reactions | $3.48 | 100–100,000 | **Provisional** |
| Instagram | Instagram Story Views | $0.084 | 100–1,000,000 | **Provisional** |
| Instagram | Instagram Video Views | $0.084 | 100–1,000,000 | Market-based |
| LinkedIn | LinkedIn Company Page Followers | $6.25 | 100–50,000 | **Provisional** |
| LinkedIn | LinkedIn Post Comments | $14.63 | 10–5,000 | **Provisional** |
| LinkedIn | LinkedIn Post Likes | $3.48 | 100–50,000 | **Provisional** |
| LinkedIn | LinkedIn Post Reactions | $3.48 | 100–50,000 | **Provisional** |
| LinkedIn | LinkedIn Post Shares | $3.48 | 100–50,000 | **Provisional** |
| LinkedIn | LinkedIn Post Views | $0.084 | 100–1,000,000 | **Provisional** |
| LinkedIn | LinkedIn Profile Followers | $6.25 | 100–50,000 | **Provisional** |
| Pinterest | Pinterest Followers | $6.25 | 100–50,000 | **Provisional** |
| Pinterest | Pinterest Pin Engagement | $3.48 | 100–100,000 | **Provisional** |
| Pinterest | Pinterest Pin Saves | $3.48 | 100–100,000 | **Provisional** |
| Snapchat | Snapchat Followers | $41.29 | 100–20,000 | Market-based |
| Snapchat | Snapchat Spotlight Engagement | $40.63 | 50–100,000 | **Provisional** |
| Snapchat | Snapchat Spotlight Views | $40.63 | 100–100,000 | Market-based |
| Snapchat | Snapchat Story Views | $41.21 | 100–100,000 | Market-based |
| Telegram | Telegram Channel Members | $3.28 | 100–100,000 | Market-based |
| Telegram | Telegram Group Members | $3.28 | 100–100,000 | Market-based |
| Telegram | Telegram Post Views | $0.26 | 100–1,000,000 | Market-based |
| Telegram | Telegram Reactions | $1.00 | 100–100,000 | Market-based |
| TikTok | TikTok Comments | $14.63 | 10–10,000 | **Provisional** |
| TikTok | TikTok Favorites | $3.48 | 100–100,000 | **Provisional** |
| TikTok | TikTok Followers | $12.52 | 100–100,000 | **Provisional** |
| TikTok | TikTok Shares | $3.48 | 100–100,000 | **Provisional** |
| TikTok | TikTok Video Likes | $2.76 | 100–100,000 | **Provisional** |
| TikTok | TikTok Video Views | $0.56 | 100–1,000,000 | **Provisional** |
| Twitch | Twitch Channel Followers | $3.59 | 100–35,000 | Market-based |
| WhatsApp | WhatsApp Channel Followers | $8.78 | 100–100,000 | Market-based |
| WhatsApp | WhatsApp Channel Reactions | $0.26 | 100–100,000 | Market-based |
| X / Twitter | X Followers | $13.86 | 100–100,000 | Market-based |
| X / Twitter | X Post Likes | $9.85 | 100–100,000 | Market-based |
| X / Twitter | X Post Replies | $14.63 | 10–10,000 | Market-based |
| X / Twitter | X Post Reposts | $2.39 | 100–50,000 | Market-based |
| X / Twitter | X Post Views | $0.04 | 1,000–1,000,000 | Market-based |
| X / Twitter | X Video Views | $0.04 | 1,000–1,000,000 | Market-based |
| YouTube | YouTube Channel Subscribers | $23.40 | 100–50,000 | **Provisional** |
| YouTube | YouTube Shorts Likes | $2.28 | 100–100,000 | **Provisional** |
| YouTube | YouTube Shorts Views | $3.96 | 100–1,000,000 | **Provisional** |
| YouTube | YouTube Video Comments | $14.63 | 10–10,000 | **Provisional** |
| YouTube | YouTube Video Likes | $2.28 | 100–100,000 | **Provisional** |
| YouTube | YouTube Video Shares | $3.48 | 100–100,000 | **Provisional** |
| YouTube | YouTube Video Views | $3.96 | 100–1,000,000 | **Provisional** |

## Launch blockers found in end-to-end testing (SMM-E2E-01)

### D2: partial delivery has no supported outcome (CRITICAL, blocks launch)

When a supplier delivers only part of an order, for example 600 of 1,000 followers:

- No action or status records a partial delivery. Staff can't honestly mark the order complete, because completing requires "delivered as ordered".
- The only honest option is **Fail**, which holds the **whole** amount for refund review. Refunds are switched off, so the customer gets nothing back, not even for the 400 that weren't delivered.
- The customer is told "Our team will review what you're owed", but nothing in the product can pay that out.

**Needed before any service opens:**
- A partial-delivery outcome that records the delivered quantity.
- An automatic refund of the undelivered part to the wallet: the total minus the charge for the delivered quantity, using the same rounding rule.
- Two-person approval, an audit trail and reconciliation for those refunds.

By decision, this is not implemented in SMM-E2E-02.

### Other launch blockers

- An approved supplier and a reviewed provider connection (sending orders to providers is switched off in code).
- A payment method customers can use: the bank account configured, or an approved processor.
- Refunds enabled (they are switched off), including the partial-delivery refunds above.
- The six launch checks recorded with real sign-off for each service, then checkout switched on.
- Supplier quotes to confirm the 38 provisional prices and replace the estimated costs.
- Hosting, DNS, backups and monitoring.
