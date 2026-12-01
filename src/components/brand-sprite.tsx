import {
  siDiscord,
  siFacebook,
  siInstagram,
  siPinterest,
  siReddit,
  siSnapchat,
  siSpotify,
  siTelegram,
  siTiktok,
  siTwitch,
  siWhatsapp,
  siX,
  siYoutube,
} from "simple-icons";
import type { PlatformIconKey } from "@/lib/catalog";

// LinkedIn isn't distributed by simple-icons; this is a plain "in" glyph.
const LINKEDIN_PATH =
  "M5.34 8.6h3.1V19H5.34zM6.9 3.6a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6M10.38 8.6h2.97v1.42h.04c.41-.78 1.43-1.6 2.94-1.6 3.14 0 3.72 2.07 3.72 4.75V19h-3.1v-5.12c0-1.22-.02-2.79-1.7-2.79-1.7 0-1.96 1.33-1.96 2.7V19h-3.1z";

const PATHS: Record<Exclude<PlatformIconKey, "website">, string> = {
  instagram: siInstagram.path,
  facebook: siFacebook.path,
  x: siX.path,
  youtube: siYoutube.path,
  tiktok: siTiktok.path,
  telegram: siTelegram.path,
  whatsapp: siWhatsapp.path,
  linkedin: LINKEDIN_PATH,
  pinterest: siPinterest.path,
  snapchat: siSnapchat.path,
  twitch: siTwitch.path,
  discord: siDiscord.path,
  reddit: siReddit.path,
  spotify: siSpotify.path,
};

/**
 * PERF-01: every platform logo's shape, once per page (server-rendered in the root layout). <PlatformIcon> points
 * at these with <use href="#pi-…">.
 */
export function PlatformIconSprite() {
  return (
    <svg aria-hidden width="0" height="0" focusable="false" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}>
      <defs>
        {Object.entries(PATHS).map(([id, d]) => (
          <symbol key={id} id={`pi-${id}`} viewBox="0 0 24 24">
            <path d={d} />
          </symbol>
        ))}
      </defs>
    </svg>
  );
}
