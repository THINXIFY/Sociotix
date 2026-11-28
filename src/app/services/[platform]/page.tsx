import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/seo/json-ld";
import { Footer } from "@/components/site/footer";
import { Header } from "@/components/site/public-header";
import { PlatformServicesPage, platformFaq } from "@/components/site/service-pages";
import { breadcrumbs, faqPage, graph, service, webPage } from "@/lib/seo/schema";
import { SERVICE_PAGE_PLATFORMS, servicePageCopy, servicePagePath, servicePlatform, SERVICES_PATH } from "@/lib/seo/service-pages";
import { SITE } from "@/lib/seo/site";
import { cachedPublishedPrices } from "@/server/catalog/public-prices";

type Props = { params: Promise<{ platform: string }> };

export const generateStaticParams = () => SERVICE_PAGE_PLATFORMS.map((p) => ({ platform: p.id }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { platform: id } = await params;
  const copy = servicePageCopy(id);
  if (!copy) return {};
  const path = servicePagePath(id);
  return {
    title: { absolute: copy.title },
    description: copy.description,
    alternates: { canonical: path },
    openGraph: { type: "website", url: path, siteName: SITE.name, title: copy.title, description: copy.description },
    twitter: { card: "summary_large_image", title: copy.title, description: copy.description },
  };
}

/** Fully prerendered, so an unknown platform is always a real 404 (the proxy also rejects it before rendering). */
export const instant = false;

export default async function PlatformServices({ params }: Props) {
  const { platform: id } = await params;
  const platform = servicePlatform(id);
  const copy = servicePageCopy(id);
  if (!platform || !copy) notFound();
  const prices = await cachedPublishedPrices();
  const path = servicePagePath(id);
  return (
    <>
      <Header page="other" />
      <main id="main">
        <PlatformServicesPage platform={platform} copy={copy} prices={prices} />
      </main>
      <Footer page="other" />
      {/* Matches the visible page: no offers or ratings (nothing is orderable until its checks pass), FAQ word for word. */}
      <JsonLd
        data={graph(
          webPage({ path, name: copy.title, description: copy.description }),
          breadcrumbs([
            { name: SITE.name, path: "/" },
            { name: "Services", path: SERVICES_PATH },
            { name: platform.name, path },
          ]),
          service({ path, name: `${platform.name} services`, description: copy.intro, serviceType: `${platform.name} marketing services`, platform: platform.name }),
          faqPage(platformFaq(copy)),
        )}
      />
    </>
  );
}
