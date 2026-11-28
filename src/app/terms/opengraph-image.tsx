import { OG_SIZE, ogImage } from "@/lib/seo/og";

export const alt = "Sociotix Terms of Service";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ eyebrow: "Legal", title: "Terms of Service", subtitle: "The rules for using Sociotix: accounts, orders, your wallet and acceptable use." });
}
