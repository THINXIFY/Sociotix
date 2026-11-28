import { OG_SIZE, ogImage } from "@/lib/seo/og";

export const alt = "Sociotix Privacy Policy";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ eyebrow: "Legal", title: "Privacy Policy", subtitle: "What Sociotix collects, why, how long it's kept and the choices you have." });
}
