import type { Metadata } from "next";
import { JsonLd } from "@/components/seo/json-ld";
import { Footer } from "@/components/site/footer";
import { Header } from "@/components/site/public-header";
import { ServicesHub } from "@/components/site/service-pages";
import { breadcrumbs, faqPage, graph, itemList, webPage } from "@/lib/seo/schema";
import { SERVICE_PAGE_PLATFORMS, SERVICES_HUB, SERVICES_PATH, servicePagePath } from "@/lib/seo/service-pages";
import { SITE } from "@/lib/seo/site";
import { cachedPublishedPrices } from "@/server/catalog/public-prices";

export const metadata: Metadata = {
  title: { absolute: SERVICES_HUB.title },
  description: SERVICES_HUB.description,
  alternates: { canonical: SERVICES_PATH },
  openGraph: { type: "website", url: SERVICES_PATH, siteName: SITE.name, title: SERVICES_HUB.title, description: SERVICES_HUB.description },
  twitter: { card: "summary_large_image", title: SERVICES_HUB.title, description: SERVICES_HUB.description },
};

export default async function ServicesPage() {
  const prices = await cachedPublishedPrices();
  return (
    <>
      <Header page="other" />
      <main id="main">
        <ServicesHub prices={prices} />
      </main>
      <Footer page="other" />
      {/* Matches the visible page: the platform list in order and the FAQ word for word. */}
      <JsonLd
        data={graph(
          webPage({ path: SERVICES_PATH, name: SERVICES_HUB.title, description: SERVICES_HUB.description, type: "CollectionPage" }),
          breadcrumbs([
            { name: SITE.name, path: "/" },
            { name: "Services", path: SERVICES_PATH },
          ]),
          itemList(
            "Social media services by platform",
            SERVICE_PAGE_PLATFORMS.map((p) => ({ name: `${p.name} services`, path: servicePagePath(p.id) })),
          ),
          faqPage([...SERVICES_HUB.faq]),
        )}
      />
    </>
  );
}
