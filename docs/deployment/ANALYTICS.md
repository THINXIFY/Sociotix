# Google Tag Manager (ANALYTICS-01)

Container **GTM-KDBRZ998** loads from the root layout (`src/components/analytics/tag-manager.tsx`, rules in
`src/lib/analytics.ts`). It runs only when **all** of these are true:

- a production build, served on `sociotix.com` or `www.sociotix.com` (never localhost, previews or staging);
- the visitor clicked **Accept** in the analytics banner (Reject, or a Global Privacy Control signal, means it never loads;
  the choice is kept in this browser's storage under `sv_consent`; "Cookie settings" in the footer reopens it);
- the page is public. Never tracked: `/admin`, `/dashboard`, `/api`, `/dev`, `/login`, `/register`,
  `/forgot-password`, `/reset-password`, `/verify-email`, `/r/…`. Moving to one of these sends
  `consent update → analytics_storage: denied`.

What the site pushes to `dataLayer`:

| Push | When |
|---|---|
| `consent default` (analytics granted; ad_storage, ad_user_data, ad_personalization denied) | before the container loads |
| `{ "gtm.start", event: "gtm.js" }` | Google's required initialisation |
| `{ event: "virtual_page_view", page_path, page_location, page_title }` | once per public route, including the first |

`page_location` is origin + path only: query strings and fragments are removed. No name, email, account ID,
payment detail or form value is ever pushed.

## Container setup (do this in Tag Manager)

1. **Google tag** (GA4 measurement ID) on the *Initialization – All Pages* trigger, with configuration parameter
   `send_page_view` = `false`.
2. **GA4 Event** tag, event name `page_view`, parameters `page_location` = `{{DLV – page_location}}`,
   `page_title` = `{{DLV – page_title}}`, trigger: *Custom Event* `virtual_page_view`.
3. Don't add a *History Change* trigger or the built-in page-view for GA4: the site already sends exactly one
   `virtual_page_view` per route, so either would double-count.
4. Keep Google Signals, ads and remarketing features off (the site denies ad consent and the privacy policy says no
   advertising use).

## Deliberate differences from Google's default snippet

- **No `<noscript>` iframe.** It would track visitors without JavaScript, who can't give consent, and it can't be
  limited to public pages. Tag Manager is consent-gated, so it's left out.
- **Loaded by script after consent**, not in `<head>` on every page, so admin and account pages never receive it.
- **Content Security Policy:** only public pages, in production builds, allow `connect-src` / `img-src` to
  `www.googletagmanager.com`, `*.google-analytics.com` and `*.analytics.google.com` (`next.config.ts`). Admin,
  dashboard, sign-in and API responses keep the strict policy. If you add tags for other vendors in the container,
  their domains must be added there too, or the browser blocks them.
