import { CATEGORY_META, platformSummary } from "@/lib/catalog";
import { OG_SIZE, ogImage } from "@/lib/seo/og";
import { SERVICE_PAGE_PLATFORMS, servicePlatform } from "@/lib/seo/service-pages";

export const alt = "Sociotix services for a social platform";
export const size = OG_SIZE;
export const contentType = "image/png";

export function generateStaticParams() {
  return SERVICE_PAGE_PLATFORMS.map((p) => ({ platform: p.id }));
}

export default async function Image({ params }: { params: Promise<{ platform: string }> }) {
  const platform = servicePlatform((await params).platform) ?? SERVICE_PAGE_PLATFORMS[0];
  const s = platformSummary(platform.id);
  return ogImage({
    eyebrow: `${platform.name} services`,
    title: `${platform.name} services on Sociotix`,
    subtitle: `${s.total} services: ${platform.tagline.toLowerCase()}. Public link only, never your password.`,
    chips: s.categories.slice(0, 3).map((c) => CATEGORY_META[c].short),
  });
}
