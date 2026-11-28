import { CATALOG_TOTALS } from "@/lib/catalog";
import { OG_SIZE, ogImage } from "@/lib/seo/og";

export const alt = "Sociotix social media services for every major platform";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({
    eyebrow: "Social media services",
    title: `${CATALOG_TOTALS.services} services across ${CATALOG_TOTALS.platforms} platforms`,
    subtitle: "Followers, views, engagement and official ad campaigns, with every order reviewed by a person.",
    chips: ["Instagram", "TikTok", "YouTube", "Telegram"],
  });
}
