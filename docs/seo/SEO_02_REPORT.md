# Sociotix — SEO-02: website-wide SEO, AEO/GEO/LLMO, brand icons and social cards

**Status:** implemented and verified on a local production build, using the production origin `https://sociotix.com`. It isn't deployed yet.

**What isn't claimed:**
- **Rankings and traffic:** no ranking or traffic outcome is claimed.
- **Keyword data:** no search-volume or keyword-difficulty figures were available, so none are quoted. The keyword work below is qualitative: it comes from live search results (SERPs) and an analysis of intent.

**What SEO-02 kept from SEO-01:**
- `metadataBase` and the canonical origin.
- The environment-aware `robots.txt`.
- The policy-driven sitemap.
- The `noindex` rules for private pages and auth pages.
- The schema builders and `serializeJsonLd`.
- The AI tool guides and their FAQs.
- The `og.tsx` card API. Its design changed, but its signature is the same.

---

## 1. Audit of the live site (before SEO-02)

The crawl covered every sitemap URL plus `/blog`, `/digital-products`, `/login` and `/register`.

**Already sound:**
- 39 indexable URLs, all returning 200.
- Each has a unique title and description, a self-referencing canonical on `https://sociotix.com`, and exactly one H1.
- Each has Open Graph and Twitter tags and structured data that parses.
- The auth pages, the empty blog and the empty marketplace are `noindex`.
- `robots.txt` blocks `/dashboard`, `/admin`, `/api/`, `/dev/` and `/r/`, and lists the sitemap.

| # | Finding | Severity | Resolution |
|---|---|---|---|
| 1 | **The core business had no landing pages.** There were 118 services on 15 platforms, but the homepage was the only page targeting them. Searches with a platform in them ("Telegram channel members service", "LinkedIn company page followers") had nowhere to land. | High | `/services` hub plus 15 platform pages (§3) |
| 2 | The homepage title didn't name the category: people search for "SMM panel", and it wasn't there. | High | New title and description (§4) |
| 3 | **`/ai-tools/opengraph-image` and `/help/opengraph-image` returned 500 in production.** The proxy treated `opengraph-image` as an unknown tool or article slug, so shared links to those two pages showed no image. | High | Proxy exception for each section's own image, plus a regression test |
| 4 | The footer's "All Services / Instagram / Facebook / YouTube / TikTok" entries and the homepage platform cards were JavaScript buttons, not links, so crawlers couldn't follow them. | Medium | Real links to the new pages (§5) |
| 5 | `/privacy` and `/terms` had no social image, and used the small `summary` card. | Medium | Their own cards plus `summary_large_image` |
| 6 | The icons were exported with a 256-colour palette, so the gradient edges were degraded. The Apple touch icon had transparent corners, which iOS renders black. There was no maskable Android icon. | Medium | Regenerated from the 850 px master (§7) |
| 7 | The social card rendered its headline at regular weight, because no bold font was loaded. | Low | Redesigned card with Manrope ExtraBold (§8) |
| 8 | There was no `llms.txt`, and the Organization data had no contact point. | Low | Added (§6) |
| 9 | There was no supported way to add Search Console or Bing meta-tag verification. | Low | Optional env vars (§10) |

---

## 2. Keyword research (qualitative)

**Method:**
- Searched the main commercial and informational queries and read what ranks.
- Classified each query by its intent and by the type of result that ranks.
- Judged whether a new domain with honest, catalog-backed pages could realistically compete.
- No volume or difficulty numbers are used or implied.

**What ranks today:**

| Query family | Who ranks | Realistic for Sociotix? |
|---|---|---|
| "best SMM panel", "SMM panel 2026", "cheapest SMM panel" | Paid "Top 10" placements on news sites (pctechmag, onrec, Cyprus Mail, Muddy River News) and Sourceforge/Slashdot directory listings. Several push the same vendor. | **No, not in the near term.** These are bought placements with very high competition. The homepage still names the category ("SMM panel") so the brand is relevant to it. |
| "SMM panel for Instagram/TikTok/YouTube" | The same listicles, plus vendor pages | **Medium-term:** the platform pages target it as "{Platform} SMM panel / services". |
| Platform plus niche metric: "Telegram channel members service", "LinkedIn company page followers", "WhatsApp channel followers", "TikTok favorites", "Snapchat Spotlight views" | Thin vendor pages, Fiverr gigs, press-release listicles. For LinkedIn and WhatsApp, the platforms' own help pages. | **Yes. This is the best opportunity:** medium- and long-tail searches with commercial intent, where a clear catalog page with real prices and honest FAQs stands out. |
| Informational: "what is an SMM panel", "is an SMM panel safe", "do SMM panels need your password", "how does SMM panel delivery work" | Mostly promotional articles; a few neutral guides | **Yes.** The intent is to understand. Direct, honest answers fit both AI answers and search, so `/services` answers these at the top and in its FAQ. |
| AI tools: "AI social media content calendar generator", "AI caption generator" | ClickUp, Taskade, CoSchedule, Wideo, AI Studios | **Long-tail only.** SEO-01's tool pages already target these; SEO-02 doesn't add pages for them (no cannibalisation). |

**Deliberate choices:**
- **No "buy …" titles.** "Buy Instagram followers" is the dominant commercial phrasing, but ordering isn't open. A "buy" page that can't sell would be misleading and would disappoint searchers.
  - Revisit this when services become orderable. The platform pages are the right place for that wording then.
- **No "real/organic followers", "non-drop", "instant" or "guaranteed" language.** Competitors use it, but Sociotix can't verify it, and the site's standing rule is no promises.
- **International English:** the copy uses neutral international English, with US spelling where it differs (the site's existing locale is `en_US`). It has no region-specific claims and no prices in local currencies.

---

## 3. New pages and their keyword map

Each URL owns one primary intent, and no two pages target the same primary phrase. Titles and descriptions live in `src/lib/seo/service-pages.ts`, and the body content comes from the real catalog.

| URL | Primary intent | Supporting intents (used naturally in copy) |
|---|---|---|
| `/` | SMM panel (brand + category) | social media services, 15 platforms |
| `/services` | SMM services by platform | "what is an SMM panel", "is an SMM panel safe", how SMM prices work |
| `/services/instagram` | Instagram SMM panel / services | Instagram followers, Reels views, story views, saves, shares, Instagram ads |
| `/services/facebook` | Facebook SMM services | page likes vs page followers, post reactions, Reels views, event and group promotion |
| `/services/x` | X (Twitter) services | X followers, reposts, replies, post views, "Twitter services" |
| `/services/youtube` | YouTube SMM services | YouTube subscribers, Shorts views, live stream promotion, YouTube ads |
| `/services/tiktok` | TikTok SMM panel | TikTok followers, views, favorites, LIVE promotion, TikTok ads |
| `/services/whatsapp` | WhatsApp channel followers | WhatsApp Business marketing messages, Click-to-WhatsApp ads, Status promotion |
| `/services/telegram` | Telegram channel members | Telegram group members, post views, reactions, channel promotion |
| `/services/linkedin` | LinkedIn company page followers | LinkedIn post engagement, profile followers, LinkedIn ads |
| `/services/pinterest` | Pinterest followers and pin saves | pin promotion, Pinterest ads |
| `/services/snapchat` | Snapchat followers, story and Spotlight views | Snapchat ads |
| `/services/twitch` | Twitch channel followers and stream promotion | Twitch community campaigns |
| `/services/discord` | Discord server promotion | community discovery, community growth |
| `/services/reddit` | Reddit post and community promotion | Reddit ads (explicitly no vote sales) |
| `/services/music` | Spotify and SoundCloud music promotion | playlist pitching (explicitly no fake streams) |
| `/services/website` | Website traffic campaigns and SEO services | technical SEO audit, local SEO |

**How each platform page avoids being a thin doorway page:**
- **Unique, honest content:**
  - **Service list:** that platform's real services, grouped by category. Each shows its real description, a published price (rendered on the server from the database, cached for minutes) or "Quoted per campaign", and "Ordering soon" or "Ready to order" as the database decides.
  - **Platform notes:** three notes on what the numbers mean on that platform, such as page likes vs followers, Spotlight vs stories, or Telegram channels vs groups.
  - **FAQ:** three platform-specific questions, plus two shared honesty answers.
- **Shared content stays secondary:** the "How ordering works" steps and the trust points are short and identical by design, and they link to the Help Center.
- **Facts that could change:** platform facts that might change were rewritten to describe how the catalog is organised. For example, "Reels views and video views are separate services" replaced claims about how Instagram counts views.

**The `/services` hub has:**
- A direct, two-sentence definition of an SMM panel near the top.
- A platform grid with service counts and categories.
- How ordering works.
- Five FAQs.

**Cannibalisation check:**
- The homepage owns the category term. `/services` owns "SMM services by platform" plus the informational SMM-panel questions.
- Each platform page owns its platform. The existing AI tool pages keep their own intents.
- A unit test asserts that titles are unique across the hub, the homepage and all 15 platform pages.

---

## 4. Metadata changes on existing pages

| URL | Before | After |
|---|---|---|
| `/` title | Sociotix — Social Media Services for Every Major Platform | **Sociotix — SMM Panel & AI Tools to Grow Your Social Reach** (57 chars; chosen by the owner 2026-11-29) |
| `/` description | Browse 118 listed social media services across 15 platforms in one clear catalog… | **An SMM panel for Instagram, TikTok, YouTube and 12 more platforms: 118 social media services, every order reviewed by a person and tracked in one dashboard.** (156 chars) |
| `/privacy`, `/terms` | `summary` card, no image | `summary_large_image`, plus their own social cards |

The counts come from `CATALOG_TOTALS`, so they can't drift from the catalog. Every other existing title and description was already unique and sized for search results, and was kept.

---

## 5. Internal linking

- **Footer, Marketplace column:** "All Services" now links to `/services`. Instagram, TikTok, YouTube, Facebook and Telegram now link to their service pages. These were buttons before.
- **Homepage platform cards:** each card gains a crawlable **Details** link to its platform page. The existing "Explore" button still filters the catalog in place, so that behaviour is unchanged.
- **Platform pages:**
  - Breadcrumbs (Home / Services / Platform).
  - A "Services for other platforms" strip linking all 14 others.
  - Links to the Help Center articles on ordering and refunds.
- **`/services`:** links to every platform page.
- **Header:** the menu is unchanged. Its items scroll to sections of the homepage, and changing them would alter the existing navigation.

---

## 6. Structured data, AEO, GEO and LLMO

| Page | JSON-LD `@graph` |
|---|---|
| `/` | Organization (now with `slogan`, `email`, a `logo` ImageObject and a `ContactPoint`), WebSite, WebPage |
| `/services` | CollectionPage, BreadcrumbList, ItemList (the 15 platform pages), FAQPage |
| `/services/<platform>` | WebPage, BreadcrumbList, **Service** (provider = Organization, `areaServed` Worldwide, audience), FAQPage |

**Honesty rules for the structured data**, enforced by unit tests and the crawl:
- **No `offers`, prices or ratings on Service nodes:** an Offer would imply something can be bought, and nothing is orderable until its launch checks pass.
- **FAQ text is word for word:** every FAQPage question and answer matches the visible text exactly.
- **No localhost URLs.**
- **No `sameAs`:** no official social profiles exist yet. Add them when they do (§11).

**For answer engines and AI search** (Google AI Overviews and AI Mode, ChatGPT Search, Perplexity, Gemini, Copilot):
- **Direct answers first:** the SMM-panel definition on `/services`, and the opening sentence of every FAQ answer.
- **Clear comparisons answered on the pages:** page likes vs followers, Reels vs video views, channels vs groups, Spotlight vs stories.
- **Trust facts in the same words on every surface:**
  - Every order is reviewed by a person.
  - Only a public link is needed, never a password.
  - Results aren't guaranteed.
  - Cancelled or rejected orders are refunded in full to the wallet.
- **`/llms.txt`** (new), following the llmstxt.org proposal:
  - A Markdown map of public pages, with one-line summaries and the key facts above.
  - Generated from the same registries as the sitemap, so it can't list a private or `noindex` page (tested).
  - It's a convenience file. `robots.txt` still decides what crawlers may access.
- **Crawler access:** production `robots.txt` allows `*`. That covers Googlebot, Bingbot, Google-Extended, GPTBot, OAI-SearchBot, ChatGPT-User, PerplexityBot and ClaudeBot. No AI crawler is blocked.

---

## 7. Logo, favicons and manifest

Every icon is regenerated from the approved 850 px master (`public/brand/Sociotix_icon_violet_favicon.png`). The mark was not redrawn: the brand exists only as PNG artwork, and a hand-made SVG would risk changing it.

| File | Before | After |
|---|---|---|
| `src/app/favicon.ico` | 16/32/48, 256-colour palette | 16/32/48, true colour |
| `public/favicon-32x32.png`, `icon-192.png`, `icon-512.png` | 256-colour palette | True colour RGBA, with the official rounded tile and transparent corners |
| `public/apple-touch-icon.png` | Transparent corners (rendered black on iOS) | **Opaque, full-bleed:** the tile's own violet gradient fills the square |
| `public/icon-maskable-512.png` | — | **New:** a full-bleed gradient with the mark (white S + lime square) inside Android's safe zone, with no seam |

**Light and dark backgrounds:**
- The violet tile reads clearly on both.
- The browser theme colours stay the same: light `#F8F9FC`, dark `#0E0F13`.
- The manifest's `theme_color` is Electric Violet.

**Manifest:**
- New fields: `id`, `scope`, `lang`, `dir`, `categories`.
- The maskable icon is added alongside the two "any" icons (tested).

**Organization logo:** `https://sociotix.com/icon-512.png`, 512×512. That's square and above Google's 112 px minimum.

---

## 8. Social sharing cards

**Redesign of `src/lib/seo/og.tsx`** (1200×630 PNG):
- **Layout:** a Graphite background with an Electric Violet glow, and an Electric Lime accent bar and eyebrow pill.
- **Text:** the headline is set in **Manrope ExtraBold** (the site's heading font) and the rest in Inter.
- **Brand:** the official wordmark, plus the app-icon mark at large size.
- **Footer row:** optional category chips and `sociotix.com`.
- **Readability:** headline size adapts to length, so text stays legible in small previews (WhatsApp, X).
- **Fonts:** SIL Open Font License, stored in `src/lib/seo/fonts/`.
- **Coverage:** all 11 existing card routes keep working with the new design, because the function signature didn't change.

**New card routes:**
- `/services/opengraph-image`
- `/services/<platform>/opengraph-image`, 15 routes, each showing the platform name, its service count and its top categories.
- `/privacy/opengraph-image`
- `/terms/opengraph-image`

**Validation:**
- All 54 sitemap pages resolve their `og:image` to an absolute `https://sociotix.com/…` URL, each a 200 `image/png` at 1200×630.
- `twitter:card` is `summary_large_image` everywhere.
- A rendering artifact was found and fixed: a hard edge from a gradient that extended past the canvas. The background was then checked pixel by pixel.

---

## 9. Performance (lab only)

**Setup:**
- A local production build in Chromium, with mobile emulation: 4× CPU slowdown, about 1.6 Mbps, 150 ms latency.
- Median of 3 runs.
- These are lab numbers. There's no field (CrUX) data yet.

| Page | FCP | LCP | CLS | HTML (gzip) |
|---|---|---|---|---|
| `/services/instagram` (new) | 2,220 ms | 2,220 ms | 0 | 49.9 kB |
| `/services` (new) | 2,388 ms | 2,388 ms | 0 | — |
| `/` | 2,228 ms | 2,280 ms | 0 | 72.4 kB |

- **No client JavaScript added:** the new pages are server components only. FAQs are native `<details>`, and prices are server-rendered.
- **Script weight:** measured the same way, it matches the existing inner pages (`/services/instagram` about 1,349 kB uncompressed, against about 1,389 kB for `/about`). All of it is the shared header and footer.
- **Biggest remaining performance item:** unchanged from SEO-01, it's the homepage's serialized catalog.

---

## 10. Validation results

| Check | Result |
|---|---|
| `tsc --noEmit` | Pass |
| ESLint | Pass |
| Vitest, full suite | **Pass:** 939 tests in 88 files before the final additions, plus the new `seo-services.test.ts` (10 tests). `seo.test.ts` was updated for the new sitemap. |
| Production build (`APP_URL=https://sociotix.com`) | Pass. `/services` and the platform pages are partially prerendered, with prices revalidated every minute. The 16 new cards are static. |
| Crawl of the local production build | 54 sitemap URLs: 200, unique titles and descriptions, canonical = sitemap URL, one H1, no `noindex`. JSON-LD parses, every FAQ question and answer is visible, there are no offers or ratings and no localhost. 72 internal links, 0 broken. 54 social images, all valid 1200×630 PNGs. `/services/myspace` returns 404. `llms.txt`, the manifest and the icons return 200. |
| Visual check | `/services` and `/services/instagram` at 1440 and 390 px: no horizontal overflow, no console errors. Homepage platform cards checked with the new Details link. |
| `robots.txt` | Local and staging builds: `Disallow: /` (non-production, as designed). Production: unchanged (`Allow: /` with private paths disallowed). |

**Tests added in `tests/unit/seo-services.test.ts`:**
- **Coverage and lookups:** every platform has a page; unknown ids and prototype keys (`__proto__`, `constructor`) are rejected.
- **Metadata:** titles and descriptions are unique and sized for search results.
- **Banned claims:** no guarantees, "real/organic", "buy", "instant", "cheapest" or "non-drop".
- **Prices:** price text never invents a number.
- **Structured data:** Service nodes have no offers or ratings.
- **`llms.txt`:** has no private paths.
- **Icons:** the maskable and Apple icons are opaque at the right sizes.
- **Proxy:** passes each section's own social image and 404s unknown platforms.

---

## 10a. Automatic submission: sitemap and IndexNow

- **Google:**
  - **Search Console sitemap:** submit `https://sociotix.com/sitemap.xml` once in Search Console. Google then re-reads it on its own schedule.
  - **The sitemap keeps itself current:** it's generated from the site, so new pages, published blog posts and published products appear in it automatically. `robots.txt` also points to it.
  - **What isn't used:** Google's old "sitemap ping" was retired in 2023. Its Indexing API is only allowed for job postings and livestream pages, so it isn't used.
- **Bing, Yandex, Seznam, Naver and the other IndexNow engines:**
  - **When it runs:** `deploy-sociotix` runs `npm run ops:indexnow` after every healthy production release.
  - **What it reads:** the live sitemap.
  - **What it sends:** new URLs on every deploy, and the whole sitemap at most once a week.
  - **Where it records progress:** `/srv/sociotix/indexnow-state.json`.
  - **It can't fail a deploy:** it skips itself outside production, and every error is reported on one line.
  - **Ownership key:** served at `https://sociotix.com/indexnow-key.txt` (production only). It's derived one way from `AUTH_SECRET` with a fixed label, so there's nothing to configure and the secret can't be recovered from it.
  - **Tested:** the submission plan, the sitemap parsing, the key format, production-only serving, and the deploy-step order with its non-fatal `|| warn`.
- **Check it after a deploy:** the deploy output ends with an `IndexNow: submitted N URL(s)…` line. Bing Webmaster Tools also shows IndexNow submissions under *IndexNow*.

## 11. Remaining external SEO tasks (owner)

1. **Deploy** (`sudo deploy-sociotix`). Then spot-check `https://sociotix.com/services/instagram`, `/llms.txt` and `/ai-tools/opengraph-image`. The last one should now return an image instead of a 500.
2. **Google Search Console:**
   - Add a **Domain property** for `sociotix.com` and verify it with the DNS TXT record Google gives you. No code is needed.
   - If you prefer a meta tag, set `GOOGLE_SITE_VERIFICATION=<code>` in `/etc/sociotix/sociotix.env` and redeploy.
   - Submit `https://sociotix.com/sitemap.xml`.
   - Request indexing for `/`, `/services` and two or three platform pages.
3. **Bing Webmaster Tools:**
   - Import the site from Search Console, or verify by DNS.
   - Alternatively, set `BING_SITE_VERIFICATION=<code>` and redeploy.
   - Submit the sitemap. Bing's index also feeds Copilot and other AI search.
4. **Rich results:** run the [Rich Results Test](https://search.google.com/test/rich-results) and the [Schema Markup Validator](https://validator.schema.org/) on `/`, `/services` and one platform page.
5. **Social previews:** paste a platform URL into the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/), the LinkedIn Post Inspector and a WhatsApp or Telegram chat to refresh their caches.
6. **Official social profiles:** create them, then add their URLs to `organization().sameAs` in `src/lib/seo/schema.ts`. This is the strongest brand-entity signal still missing.
7. **Measure for 4–8 weeks**, then extend pages based on what you see:
   - **Search Console Performance (queries):** these validate §3. Extend the platform pages that gain impressions.
   - **Pages (indexing).**
   - **Core Web Vitals (field data).**
8. **When ordering opens for a service:**
   - The platform pages update on their own ("Ready to order" and the price).
   - Consider "buy …" phrasing in titles only then, and only for services that are actually orderable.
   - Re-run this report's checks.
9. **Earned trust (off-site):**
   - Genuine reviews on an independent platform once real customers exist.
   - A short press or launch page.
   - Listings in honest directories. Avoid paid "Top 10" placements: they're advertising, and many are already flagged as promotional.
10. **Content roadmap:** the SEO-01 §11 guides, plus platform how-to articles that link to the matching service page, for example "How Telegram channel views work" linking to `/services/telegram`.

## Scope kept

- **Commercial switches:** no checkout, ordering, payment, supplier, refund or AI-generation setting was changed. Every service still shows "Ordering soon".
- **Design and content:** no redesign. The new pages reuse the site's existing typography, cards and tokens. The header menu and the homepage's catalog behaviour are unchanged.
- **Data:** no fabricated reviews, ratings, prices, volumes or platform statistics.
