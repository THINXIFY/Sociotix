/**
 * With Cache Components, a dynamic route whose generateStaticParams returns nothing fails the build. While a section
 * (blog posts, digital products) has nothing published, prerender one reserved slug instead: it can never be a real
 * slug, the proxy answers it with a 404, and the page renders not-found for it.
 */
export const PLACEHOLDER_SLUG = "__none";

export const withPlaceholder = (params: { slug: string }[]) => (params.length ? params : [{ slug: PLACEHOLDER_SLUG }]);
