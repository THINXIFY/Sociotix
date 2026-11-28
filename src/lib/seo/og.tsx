import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImageResponse } from "next/og";

/*
 * Shared 1200×630 social-sharing card (SEO-01, redesigned in SEO-02).
 *
 * Brand palette: Graphite background, an Electric Violet glow and app-icon mark, Electric Lime accents. Fonts are the
 * site's own: Manrope ExtraBold for the headline, Inter for the rest (SIL Open Font License, files in ./fonts).
 * Every asset is read from disk once per process with a literal path, so the build traces exactly these files.
 * No claims beyond the page's own copy; text is sized to stay legible when previews are shown small (WhatsApp, X).
 */

export const OG_SIZE = { width: 1200, height: 630 };

const GRAPHITE = "#141519";
const LIME = "#C8FF52";

const cache = new Map<string, Buffer>();
const read = (rel: string) => {
  let b = cache.get(rel);
  if (!b) cache.set(rel, (b = readFileSync(join(process.cwd(), rel))));
  return b;
};
const dataUri = (rel: string) => `data:image/png;base64,${read(rel).toString("base64")}`;
const logo = () => dataUri("public/brand/web/logo-dark.png"); // 504×120, white wordmark with violet "tix"
const mark = () => dataUri("public/icon-512.png"); // the violet app icon with the lime square

const fonts = () => [
  { name: "Manrope", data: read("src/lib/seo/fonts/manrope-800.woff"), weight: 800 as const, style: "normal" as const },
  { name: "Inter", data: read("src/lib/seo/fonts/inter-500.woff"), weight: 500 as const, style: "normal" as const },
  { name: "Inter", data: read("src/lib/seo/fonts/inter-700.woff"), weight: 700 as const, style: "normal" as const },
];

/** Headline size that keeps long titles to about three lines inside the text column. */
const titleSize = (t: string) => (t.length <= 28 ? 76 : t.length <= 44 ? 64 : t.length <= 64 ? 54 : 46);

export function ogImage({ eyebrow, title, subtitle, chips = [] }: { eyebrow: string; title: string; subtitle: string; chips?: string[] }) {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: `radial-gradient(circle at 82% 18%, #3d2a85 0%, #251c4d 28%, ${GRAPHITE} 62%)`, color: "#ffffff", fontFamily: "Inter" }}>
        {/* The top-right violet glow is the root background: an absolutely positioned gradient that overflows the
            canvas renders with a hard edge in ImageResponse. A soft second glow sits bottom-left. */}
        <div style={{ position: "absolute", bottom: -320, left: -200, width: 640, height: 640, borderRadius: 640, background: "radial-gradient(circle, rgba(112,71,235,0.22) 0%, rgba(20,21,25,0) 65%)" }} />
        {/* Lime accent bar on the left edge. */}
        <div style={{ position: "absolute", top: 0, left: 0, width: 12, height: "100%", background: LIME }} />

        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 790, height: "100%", padding: "64px 0 56px 84px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- rendered by ImageResponse, not the browser */}
          <img src={logo()} alt="" width={235} height={56} />

          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 18px 8px 14px", borderRadius: 999, background: "rgba(200,255,82,0.12)", border: "1.5px solid rgba(200,255,82,0.45)", color: LIME, fontSize: 22, fontWeight: 700, letterSpacing: 2.5, textTransform: "uppercase" }}>
                <div style={{ width: 10, height: 10, borderRadius: 3, background: LIME }} />
                {eyebrow}
              </div>
            </div>
            <div style={{ marginTop: 26, fontFamily: "Manrope", fontSize: titleSize(title), fontWeight: 800, lineHeight: 1.06, letterSpacing: -1.5 }}>{title}</div>
            <div style={{ marginTop: 22, fontSize: 28, lineHeight: 1.4, color: "rgba(255,255,255,0.74)" }}>{subtitle}</div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {chips.slice(0, 4).map((c) => (
              <div key={c} style={{ display: "flex", padding: "7px 16px", borderRadius: 999, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.16)", fontSize: 20, color: "rgba(255,255,255,0.86)" }}>
                {c}
              </div>
            ))}
            <div style={{ display: "flex", marginLeft: chips.length ? 8 : 0, fontSize: 22, fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>sociotix.com</div>
          </div>
        </div>

        {/* The app-icon mark, large, as the visual anchor on the right, on a soft violet glow (a radial gradient:
            box-shadow on a rotated element renders as an unrotated rectangle in ImageResponse). */}
        <div style={{ position: "absolute", right: 22, top: 115, width: 440, height: 440, borderRadius: 440, background: "radial-gradient(circle, rgba(112,71,235,0.6) 0%, rgba(112,71,235,0.22) 42%, rgba(20,21,25,0) 70%)" }} />
        <div style={{ position: "absolute", right: 92, top: 165, display: "flex", width: 300, height: 300, transform: "rotate(-6deg)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- rendered by ImageResponse, not the browser */}
          <img src={mark()} alt="" width={300} height={300} />
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: fonts() },
  );
}
