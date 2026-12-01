import { Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Platform, PlatformIconKey } from "@/lib/catalog";

/*
 * PERF-01: platform logos are drawn once per page by <PlatformIconSprite /> (root layout) and referenced here with
 * <use>, so a page with dozens of logos carries each shape only once and the icon library stays out of the
 * browser bundle.
 */

export function PlatformIcon({
  icon,
  className,
  title,
}: {
  icon: PlatformIconKey;
  className?: string;
  title?: string;
}) {
  if (icon === "website") {
    return <Globe className={cn("size-4", className)} strokeWidth={2.2} aria-label={title} aria-hidden={title ? undefined : true} />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("size-4", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <use href={`#pi-${icon}`} />
    </svg>
  );
}

const TILE_SIZES = {
  xs: "size-6 rounded-md [&_svg]:size-3.5",
  sm: "size-8 rounded-lg [&_svg]:size-4",
  md: "size-11 rounded-xl [&_svg]:size-5",
  lg: "size-14 rounded-2xl [&_svg]:size-7",
} as const;

export function PlatformTile({
  platform,
  size = "md",
  className,
}: {
  platform: Platform;
  size?: keyof typeof TILE_SIZES;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center ring-1 ring-black/5 ring-inset dark:ring-white/10",
        TILE_SIZES[size],
        className,
      )}
      style={{ backgroundColor: platform.color, color: platform.ink }}
    >
      <PlatformIcon icon={platform.icon} />
    </span>
  );
}

/** Web-sized copies of the approved artwork in public/brand (originals stay there for downloads). */
export const LOGO_FILES = {
  logoLight: { src: "/brand/web/logo-light.png", width: 505, height: 120 },
  logoDark: { src: "/brand/web/logo-dark.png", width: 504, height: 120 },
  iconViolet: { src: "/brand/web/icon-violet-128.png", width: 128, height: 128 },
  iconBlack: { src: "/brand/web/icon-black-128.png", width: 128, height: 128 },
} as const;

type LogoVariant = "horizontal" | "icon" | "responsive";
type LogoSurface = "auto" | "light" | "dark";

/* eslint-disable @next/next/no-img-element -- small static brand files with fixed dimensions; no optimisation pipeline needed */
function Art({ asset, className, alt }: { asset: (typeof LOGO_FILES)[keyof typeof LOGO_FILES]; className?: string; alt: string }) {
  return <img src={asset.src} width={asset.width} height={asset.height} alt={alt} decoding="async" draggable={false} className={cn("block w-auto max-w-none select-none", className)} />;
}

/**
 * The official Sociotix logo. `surface="auto"` follows the theme (dark-text logo on light, white logo on dark);
 * `light`/`dark` pin it for fixed backgrounds. `icon` shows the violet mark alone; `responsive` uses the mark
 * on phones and the full logo from 640px. Height comes from className (default h-8).
 */
export function Logo({ className, variant = "horizontal", surface = "auto", alt = "Sociotix" }: { className?: string; variant?: LogoVariant; surface?: LogoSurface; alt?: string }) {
  const h = "h-full";
  const horizontal =
    surface === "auto" ? (
      <>
        <Art asset={LOGO_FILES.logoLight} alt={alt} className={cn(h, "dark:hidden")} />
        <Art asset={LOGO_FILES.logoDark} alt={alt} className={cn(h, "hidden dark:block")} />
      </>
    ) : (
      <Art asset={surface === "dark" ? LOGO_FILES.logoDark : LOGO_FILES.logoLight} alt={alt} className={h} />
    );
  const icon = <Art asset={LOGO_FILES.iconViolet} alt={alt} className={h} />;
  return (
    <span className={cn("inline-flex h-8 shrink-0 items-center", className)}>
      {variant === "icon" ? icon : variant === "horizontal" ? horizontal : (
        <>
          <span className="contents sm:hidden">{icon}</span>
          <span className="hidden h-full sm:contents">{horizontal}</span>
        </>
      )}
    </span>
  );
}
/* eslint-enable @next/next/no-img-element */
