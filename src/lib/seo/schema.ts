import { absoluteUrl, SITE } from "./site";

/**
 * Centralised schema.org (JSON-LD) builders (SEO-01). Every value must match
 * what the page visibly shows: no ratings, reviews, prices, offers or
 * availability that isn't real. Render with <JsonLd>, which escapes safely.
 */

type Thing = Record<string, unknown>;

const ORG_ID = () => `${absoluteUrl("/")}#organization`;
const SITE_ID = () => `${absoluteUrl("/")}#website`;

export function organization(): Thing {
  return {
    "@type": "Organization",
    "@id": ORG_ID(),
    name: SITE.name,
    url: absoluteUrl("/"),
    description: SITE.description,
    slogan: SITE.tagline,
    email: SITE.contactEmail,
    logo: { "@type": "ImageObject", "@id": `${absoluteUrl("/")}#logo`, url: absoluteUrl("/icon-512.png"), contentUrl: absoluteUrl("/icon-512.png"), width: 512, height: 512, caption: SITE.name },
    image: { "@id": `${absoluteUrl("/")}#logo` },
    // The public contact address shown in the footer, privacy policy and media kit. No phone number exists, so none is listed.
    contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: SITE.contactEmail, availableLanguage: ["English"] },
  };
}

/**
 * A catalog service family on a /services/<platform> page (SEO-02). Deliberately no `offers`: listing a price as an
 * Offer would imply it can be bought, and ordering opens per service only after its launch checks. No ratings either.
 */
export function service({ path, name, description, serviceType, platform }: { path: string; name: string; description: string; serviceType: string; platform: string }): Thing {
  return {
    "@type": "Service",
    "@id": `${absoluteUrl(path)}#service`,
    name,
    description,
    serviceType,
    url: absoluteUrl(path),
    provider: { "@id": ORG_ID() },
    areaServed: { "@type": "Place", name: "Worldwide" },
    audience: { "@type": "Audience", audienceType: `${platform} creators, brands and businesses` },
  };
}

export function website(): Thing {
  return { "@type": "WebSite", "@id": SITE_ID(), name: SITE.name, url: absoluteUrl("/"), publisher: { "@id": ORG_ID() }, inLanguage: "en" };
}

/** `about` links the page to the Organization node (used by the About page, which emits that node too). */
export function webPage({ path, name, description, type = "WebPage", about = false, dateModified }: { path: string; name: string; description: string; type?: "WebPage" | "CollectionPage" | "AboutPage"; about?: boolean; dateModified?: string | null }): Thing {
  return { "@type": type, "@id": `${absoluteUrl(path)}#webpage`, url: absoluteUrl(path), name, description, isPartOf: { "@id": SITE_ID() }, ...(about ? { about: { "@id": ORG_ID() } } : {}), ...(dateModified ? { dateModified } : {}), inLanguage: "en" };
}

export function breadcrumbs(items: { name: string; path: string }[]): Thing {
  return { "@type": "BreadcrumbList", itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: absoluteUrl(it.path) })) };
}

/** Only for questions and answers shown on the page, word for word. */
export function faqPage(items: { q: string; a: string }[]): Thing {
  return { "@type": "FAQPage", mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) };
}

export function itemList(name: string, items: { name: string; path: string }[]): Thing {
  return { "@type": "ItemList", name, itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, url: absoluteUrl(it.path) })) };
}

/**
 * A tool that customers can actually use right now. Never emitted for tools
 * that are coming soon. The free offer reflects the real daily allowance for
 * signed-in accounts; no ratings are included because none exist.
 */
export function webApplication({ path, name, description, featureList }: { path: string; name: string; description: string; featureList: string[] }): Thing {
  return {
    "@type": "WebApplication",
    name,
    url: absoluteUrl(path),
    description,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Any (web browser)",
    featureList,
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    provider: { "@id": ORG_ID() },
  };
}

/**
 * A published blog article. Only for articles with a real publication date; the author is the
 * Organization (team credit) or a named person, exactly as shown on the page.
 */
export function blogPosting({ path, headline, description, datePublished, dateModified, image, author, keywords }: { path: string; headline: string; description: string; datePublished: string; dateModified?: string; image: string; author: { name: string; kind: "organization" | "person" }; keywords: string[] }): Thing {
  return {
    "@type": "BlogPosting",
    "@id": `${absoluteUrl(path)}#article`,
    mainEntityOfPage: { "@id": `${absoluteUrl(path)}#webpage` },
    headline,
    description,
    datePublished,
    dateModified: dateModified ?? datePublished,
    image: [absoluteUrl(image)],
    author: author.kind === "organization" ? { "@id": ORG_ID() } : { "@type": "Person", name: author.name },
    publisher: { "@id": ORG_ID() },
    keywords: keywords.join(", "),
    inLanguage: "en",
  };
}

/** One JSON-LD document for a page: a @graph of the given nodes. */
export function graph(...nodes: Thing[]): Thing {
  return { "@context": "https://schema.org", "@graph": nodes };
}

/** Serialises JSON-LD for a <script> tag: escapes characters that could end the tag or break parsing. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
