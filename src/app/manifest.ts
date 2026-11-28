import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo/site";

/**
 * Web app manifest (SEO-02): names, the violet Sociotix icon for home screens and app switchers, and a maskable
 * full-bleed variant so Android can crop it to any shape without cutting off the mark.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: SITE.name,
    short_name: SITE.name,
    description: SITE.description,
    start_url: "/",
    scope: "/",
    display: "browser",
    lang: "en",
    dir: "ltr",
    background_color: "#F8F9FC",
    theme_color: "#7047EB",
    categories: ["business", "social", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
