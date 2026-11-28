import { isIndexableTool } from "@/lib/ai/guides";
import { AI_TOOLS, aiToolHref } from "@/lib/ai/registry";
import { CATALOG_TOTALS } from "@/lib/catalog";
import { HELP_ARTICLES, helpHref } from "@/lib/help/articles";
import { PRIVACY_PATH, privacyPolicyPublished } from "@/lib/legal/privacy";
import { TERMS_PATH, termsPublished } from "@/lib/legal/terms";
import { SERVICE_PAGE_PLATFORMS, servicePageCopy, servicePagePath, SERVICES_HUB, SERVICES_PATH } from "@/lib/seo/service-pages";
import { absoluteUrl, SITE } from "@/lib/seo/site";
import { SOCIAL_ROUTES } from "@/lib/social/platforms";

/**
 * /llms.txt (SEO-02, LLMO): a plain-Markdown map of the public site for AI assistants and answer engines, following
 * the llmstxt.org proposal. Built from the same registries as the sitemap, so it lists only public, indexable pages,
 * and it states only facts the site itself shows. It's a convenience, not a crawl permission: robots.txt still rules.
 */
export function llmsTxt(): string {
  const link = (title: string, path: string, note?: string) => `- [${title}](${absoluteUrl(path)})${note ? `: ${note}` : ""}`;
  const tools = AI_TOOLS.filter((t) => isIndexableTool(t.id));
  return [
    `# ${SITE.name}`,
    "",
    `> ${SITE.name} is an SMM panel and social media marketing platform: ${CATALOG_TOTALS.services} social media services across ${CATALOG_TOTALS.platforms} platforms, ${SITE.aiName} tools for planning content, and a social media management workspace.`,
    "",
    "Key facts, as stated on the site:",
    "- Every order is reviewed by a person before work starts.",
    "- Orders need only a public link to a profile or post. Sociotix never asks for passwords or login codes.",
    "- Results, retention and timing on social platforms are not guaranteed.",
    "- A service can be ordered only after its pricing, supplier, fulfilment, payment and compliance checks are complete; until then it is listed as Ordering soon.",
    "- Cancelled or rejected orders are refunded in full to the customer's Sociotix wallet.",
    `- Contact: ${SITE.contactEmail}`,
    "",
    "## Services",
    "",
    link("All social media services by platform", SERVICES_PATH, SERVICES_HUB.definition.a),
    ...SERVICE_PAGE_PLATFORMS.map((p) => link(`${p.name} services`, servicePagePath(p.id), servicePageCopy(p.id)?.description)),
    "",
    `## ${SITE.aiName}`,
    "",
    link(`${SITE.aiName} tools`, "/ai-tools", "AI tools for social media content and growth, launching in stages."),
    ...tools.map((t) => link(t.name, aiToolHref(t), t.tagline)),
    link("Social Management", SOCIAL_ROUTES.landing, "One workspace for the social accounts you manage."),
    link("AI plans and pricing", "/pricing"),
    "",
    "## Help Center",
    "",
    link("Help Center", "/help"),
    ...HELP_ARTICLES.map((a) => link(a.title, helpHref(a.slug), a.description)),
    "",
    "## About",
    "",
    link("About Sociotix", "/about"),
    link("Media kit", "/media-kit"),
    ...(privacyPolicyPublished() ? [link("Privacy Policy", PRIVACY_PATH)] : []),
    ...(termsPublished() ? [link("Terms of Service", TERMS_PATH)] : []),
    "",
  ].join("\n");
}

