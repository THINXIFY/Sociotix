"use client";

import * as React from "react";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "motion/react";
import type { ServiceCategory, ServiceStatus } from "@/lib/catalog";

/* -------------------------------------------------------------------------- */
/*  Preview dialog — stands in for pages that don't exist yet                 */
/* -------------------------------------------------------------------------- */

export interface PreviewInfo {
  title: string;
  description?: string;
  /** Optional next step that leads to a page that already exists. */
  action?: { label: string; href: string };
  /** A catalog service: shows the service quick-view instead of the generic preview. */
  service?: {
    platformId: string;
    category: string;
    description: string;
    price: string | null;
    /** Published price per unit block (e.g. per 1,000); absent when not priced. */
    amount?: number | null;
    /** The exact rate in micro-dollars; example totals are calculated from it. */
    micros?: number | null;
    unit?: string;
    limits?: { min: number; max: number } | null;
    /** Campaign services are quoted per campaign. */
    quote?: boolean;
    orderable?: boolean;
  };
}

const PreviewContext = React.createContext<(info: PreviewInfo) => void>(() => {});

export const usePreview = () => React.useContext(PreviewContext);

function PreviewProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfo] = React.useState<PreviewInfo | null>(null);
  const [open, setOpen] = React.useState(false);

  const show = React.useCallback((next: PreviewInfo) => {
    setInfo(next);
    setOpen(true);
  }, []);

  return (
    <PreviewContext.Provider value={show}>
      {children}
      {/* PERF-01: the dialog (and the catalog and price helpers it needs) loads the first time it opens. */}
      {info ? (
        <React.Suspense fallback={null}>
          <PreviewDialog info={info} open={open} onOpenChange={setOpen} />
        </React.Suspense>
      ) : null}
    </PreviewContext.Provider>
  );
}

const PreviewDialog = React.lazy(() => import("./preview-dialog"));

/* -------------------------------------------------------------------------- */
/*  Marketplace filters — shared so other sections can deep-link into them    */
/* -------------------------------------------------------------------------- */

export type CategoryFilter = ServiceCategory | "all";
export type StatusFilter = ServiceStatus | "all";

interface CatalogFilters {
  platform: string;
  category: CategoryFilter;
  status: StatusFilter;
  query: string;
}

interface CatalogFilterContextValue extends CatalogFilters {
  update: (patch: Partial<CatalogFilters>) => void;
  reset: () => void;
  /** Apply filters, then scroll the marketplace into view. */
  explore: (patch?: Partial<CatalogFilters>) => void;
}

const DEFAULT_FILTERS: CatalogFilters = {
  platform: "all",
  category: "all",
  status: "all",
  query: "",
};

const CatalogFilterContext = React.createContext<CatalogFilterContextValue | null>(null);

export function useCatalogFilters() {
  const ctx = React.useContext(CatalogFilterContext);
  if (!ctx) throw new Error("useCatalogFilters must be used inside <Providers>");
  return ctx;
}

function CatalogFilterProvider({ children }: { children: React.ReactNode }) {
  const [filters, setFilters] = React.useState<CatalogFilters>(DEFAULT_FILTERS);

  const value = React.useMemo<CatalogFilterContextValue>(
    () => ({
      ...filters,
      update: (patch) => setFilters((f) => ({ ...f, ...patch })),
      reset: () => setFilters(DEFAULT_FILTERS),
      explore: (patch) => {
        setFilters({ ...DEFAULT_FILTERS, ...patch });
        requestAnimationFrame(() =>
          document.getElementById("services")?.scrollIntoView({ block: "start" }),
        );
      },
    }),
    [filters],
  );

  return <CatalogFilterContext.Provider value={value}>{children}</CatalogFilterContext.Provider>;
}

/* -------------------------------------------------------------------------- */

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
      <MotionConfig reducedMotion="user">
        <PreviewProvider>
          <CatalogFilterProvider>{children}</CatalogFilterProvider>
        </PreviewProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
