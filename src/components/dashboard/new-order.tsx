"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  ClipboardPaste,
  Info,
  Clock3,
  Compass,
  Heart,
  History,
  Lock,
  Pencil,
  Repeat,
  Search,
  SearchX,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { PlatformIcon, PlatformTile } from "@/components/brand";
import { TourHelpButton } from "@/components/tour/guided-tour";
import { CATEGORY_ICONS } from "@/components/site/primitives";
import { OrderPromise } from "@/components/site/trust";
import { formatCents, orderTotalCents } from "@/lib/money";
import { priceMicros, usePublishedPrices } from "@/lib/published-prices";
import {
  CATEGORY_DELIVERY,
  CATEGORY_FIELDS,
  CATEGORY_META,
  CATEGORY_ORDER,
  isQuantityBased,
  matchesQuery,
  type OrderField,
  type Platform,
  PLATFORM_BY_ID,
  PLATFORMS,
  requirementsOf,
  type Service,
  SERVICE_BY_ID,
  SERVICES,
  type ServiceCategory,
} from "@/lib/catalog";
import { count, DEMO_WALLET, money, usd } from "@/lib/demo-account";
import { formatPrice as formatCatalogPrice, useDisplay } from "@/lib/i18n";
import { isForeignHost, LINK_HOSTS, parseLink } from "@/lib/links";
import { api } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import {
  clearReorderDraft,
  type LocalOrder,
  readReorderDraft,
  saveReorderDraft,
  useDemoOrders,
  useFavorites,
} from "./demo-store";
import { CryptoCheckoutDialog, type OrderRequest, useCryptoAvailability } from "./crypto-checkout";
import { useMethodReadiness } from "./live-deposit";
import { useLiveAccount } from "./live-account";
import { CryptoIcon } from "./wallet-ui";
import { FavoriteButton } from "./favorite-button";
import { FINDER_QUERY_KEY } from "./finder-key";
import { FxNote } from "./region";
import { dashButton, DemoTag, FINDER_ROUTE, ordersHref, Panel, ROUTES, useHydrated } from "./shared";
import { Select } from "@/components/ui/select";

/* -------------------------------------------------------------------------- */
/*  Steps, validation & pricing                                               */
/* -------------------------------------------------------------------------- */

type Step = 0 | 1 | 2 | 3;
/** What customers see: platform and service are picked on one screen, so there are three steps. */
const VISIBLE_STEPS = ["Choose service", "Details", "Review"] as const;
const visibleOf = (s: Step) => (s <= 1 ? 0 : s - 1);
type Values = Record<string, string>;

const PASSWORD_HINT = /\b(password|passcode|pwd|login code|2fa code)\b/i;

const parseNumber = (value: string) => Number(value.replace(/[,\s]/g, ""));

function fieldError(field: OrderField, raw: string | undefined, service: Service): string | null {
  const value = (raw ?? "").trim();
  if (!value) {
    if (!field.required) return null;
    if (field.kind === "consent") return "Please confirm to continue.";
    if (field.kind === "select") return `Choose a ${field.label.toLowerCase()}.`;
    return `${field.label} is required.`;
  }
  switch (field.kind) {
    case "link": {
      const url = parseLink(value);
      if (!url) return "Enter a full link, like https://…";
      // On a known social platform, the bare site (e.g. https://facebook.com) isn't a page, profile or post.
      if (LINK_HOSTS[service.platformId] && !isForeignHost(url, service.platformId) && url.pathname.replace(/\/+$/, "") === "" && !url.search)
        return "Add the full link to your page, profile or post, not just the website.";
      return null;
    }
    case "quantity": {
      const n = parseNumber(value);
      if (!/^[\d,\s]+$/.test(value) || !Number.isInteger(n) || n <= 0) return "Enter a whole number above zero.";
      const limits = service.limits;
      if (limits && n < limits.min) return `The minimum for this service is ${count(limits.min)}.`;
      if (limits && n > limits.max) return `The maximum for this service is ${count(limits.max)}.`;
      return null;
    }
    case "budget": {
      const n = parseNumber(value);
      if (!/^\d[\d,]*(\.\d{1,2})?$/.test(value) || !(n > 0)) return "Enter an amount above zero, like 250 or 250.00.";
      return null;
    }
    case "text":
    case "textarea":
      return value.length < 3 ? "Add a little more detail." : null;
    default:
      return null;
  }
}

function fieldWarning(field: OrderField, raw: string | undefined, platform: Platform): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (PASSWORD_HINT.test(value)) return "Never share passwords or login codes. Sociotix will never ask for them.";
  if (field.kind === "link") {
    const url = parseLink(value);
    if (url && isForeignHost(url, platform.id)) {
      return `This doesn't look like a ${platform.name} link. Double-check it before you continue.`;
    }
  }
  return null;
}

const formErrors = (service: Service, values: Values) =>
  Object.fromEntries(
    CATEGORY_FIELDS[service.category]
      .map((f) => [f.id, fieldError(f, values[f.id], service)] as const)
      .filter(([, e]) => e),
  ) as Record<string, string>;

/** Catalog prices are in USD, so they follow the display currency like every other amount. */
const formatPrice = (amount: number, currency: string) => (currency === "USD" ? money(amount) : formatCatalogPrice(amount, currency));

/**
 * Only computes totals when a real pricing rule exists. Never estimates: the total is the shared calculation in
 * lib/money (exact, rounded once, half-up to the cent), the same one the server charges.
 */
function pricing(service: Service | null, values: Values) {
  if (!service?.price) return null;
  const { amount, currency, unit } = service.price;
  const qty = parseNumber(values.quantity ?? "");
  const cents =
    isQuantityBased(service.category) && unit === "per 1,000" && Number.isSafeInteger(qty) && qty > 0
      ? orderTotalCents("per1000", priceMicros(service.price), qty)
      : null;
  return { unit: `${formatPrice(amount, currency)} ${unit}`, total: cents === null ? null : currency === "USD" ? formatCents(cents) : formatCatalogPrice(cents / 100, currency) };
}

function displayValue(field: OrderField, raw: string | undefined) {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (field.kind === "quantity") return count(parseNumber(value));
  if (field.kind === "budget") return money(parseNumber(value));
  if (field.kind === "consent") return "Confirmed";
  return value;
}

/* -------------------------------------------------------------------------- */
/*  Flow                                                                      */
/* -------------------------------------------------------------------------- */

/** A reorder in progress: where it came from and anything the customer needs to fix. */
interface ReorderInfo {
  orderId: string;
  /** Null when the order can't be found. */
  order: LocalOrder | null;
  notice: string | null;
  /** Whether choosing a service or completing the details clears the notice. */
  resolvedBy: "service" | "details";
  /** True when details were copied (or restored) for the original service. */
  copied: boolean;
  restored: boolean;
}

interface InitialState {
  step: Step;
  platformId: string | null;
  serviceId: string | null;
  values: Values;
  touched: Record<string, boolean>;
  reorder: ReorderInfo | null;
  /** Opened from a Smart Order Assistant draft (AI-05): service and quantity pre-filled, nothing else. */
  aiDraft: boolean;
  /** Back from adding funds for this order: the deposit to follow, and whether to place the order once it's credited. */
  resume?: { deposit: string | null; autoPlace: boolean } | null;
}

type BrowseView = "browse" | "favorites";

const BLANK: InitialState = { step: 0, platformId: null, serviceId: null, values: {}, touched: {}, reorder: null, aiDraft: false };

/** Values copied from a previous order: only the target and amount, never free-text notes. */
function copiedValues(order: LocalOrder, service: Service): Values {
  const values: Values = {};
  for (const f of CATEGORY_FIELDS[service.category]) {
    if (f.kind === "link") values[f.id] = order.link;
    if (f.kind === "quantity") values[f.id] = String(order.quantity);
  }
  return values;
}

const listOf = (labels: string[]) =>
  labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;

/** Prepares an editable draft from a previous order, checked against the service's current requirements. */
function reorderState(orderId: string, orders: LocalOrder[]): InitialState {
  const order = orders.find((o) => o.id === orderId) ?? null;
  if (!order) {
    return {
      ...BLANK,
      reorder: { orderId, order: null, restored: false, copied: false, resolvedBy: "service", notice: `We couldn't find order ${orderId}. Choose a service to start a new order.` },
    };
  }
  const draft = readReorderDraft(order.id);
  const service = SERVICE_BY_ID[draft?.serviceId ?? order.serviceId];
  if (!service) {
    return {
      ...BLANK,
      reorder: {
        orderId,
        order,
        restored: false,
        copied: false,
        resolvedBy: "service",
        notice: "The service from this order is no longer available. Choose a service to continue.",
      },
    };
  }

  const fields = CATEGORY_FIELDS[service.category];
  const values = draft ? { ...draft.values } : copiedValues(order, service);
  const errors = formErrors(service, values);
  const invalid = Object.keys(values).filter((id) => errors[id]);
  const missing = fields.filter((f) => errors[f.id] && !values[f.id] && f.kind !== "consent");

  let notice: string | null = null;
  if (!fields.some((f) => f.kind === "quantity") && !draft) {
    notice = "This service no longer uses a quantity. Add the details it needs now.";
  } else if (invalid.length) {
    notice = "Some copied details don't meet this service's current requirements. Update the highlighted fields.";
  } else if (missing.length) {
    notice = `Add ${listOf(missing.map((f) => f.label.toLowerCase()))} to continue. Written details aren't copied from previous orders.`;
  }

  return {
    ...BLANK,
    step: Object.keys(errors).length ? 2 : 3,
    platformId: service.platformId,
    serviceId: service.id,
    values,
    // Show problems with copied values straight away.
    touched: Object.fromEntries(Object.keys(values).map((id) => [id, true])),
    reorder: { orderId, order, notice, restored: Boolean(draft), copied: true, resolvedBy: "details" },
  };
}

/* An order kept safe while the customer adds funds with NOWPayments (this browser only, for a day). */
const PAY_DRAFT_KEY = "sv_order_pay_draft";
interface PayDraft {
  serviceId: string;
  values: Values;
  autoPlace: boolean;
  deposit?: string;
  at: number;
}
function readPayDraft(): PayDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(PAY_DRAFT_KEY) ?? "null") as PayDraft | null;
    return d && typeof d.serviceId === "string" && Date.now() - d.at < 86_400_000 ? d : null;
  } catch {
    return null;
  }
}
function savePayDraft(d: PayDraft) {
  try {
    localStorage.setItem(PAY_DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* storage unavailable: the order just won't be restored */
  }
}
function clearPayDraft() {
  try {
    localStorage.removeItem(PAY_DRAFT_KEY);
  } catch {
    /* nothing to clear */
  }
}

function initialState(params: URLSearchParams, orders: LocalOrder[]): InitialState {
  // Back from paying with NOWPayments: the same order, on Review.
  if (params.get("resume")) {
    const draft = readPayDraft();
    const service = draft ? SERVICE_BY_ID[draft.serviceId] : null;
    if (draft && service) {
      const ref = params.get("deposit");
      return {
        ...BLANK,
        step: 3,
        platformId: service.platformId,
        serviceId: service.id,
        values: draft.values,
        touched: Object.fromEntries(Object.keys(draft.values).map((id) => [id, true])),
        resume: { deposit: ref && /^DEP-[A-Z0-9]{4,20}$/.test(ref) ? ref : (draft.deposit ?? null), autoPlace: draft.autoPlace },
      };
    }
  }
  const reorder = params.get("reorder");
  if (reorder) return reorderState(reorder, orders);
  const service = SERVICE_BY_ID[params.get("service") ?? ""];
  if (service) {
    // A Smart Order Assistant draft carries a quantity; it lands on Configure, where the wizard's own checks apply.
    const values: Values = {};
    const quantity = params.get("quantity");
    const field = CATEGORY_FIELDS[service.category].find((f) => f.kind === "quantity");
    if (field && quantity && /^\d{1,9}$/.test(quantity)) values[field.id] = quantity;
    return { ...BLANK, step: 2, platformId: service.platformId, serviceId: service.id, values, touched: Object.fromEntries(Object.keys(values).map((id) => [id, true])), aiDraft: params.get("from") === "ai" };
  }
  const platform = PLATFORM_BY_ID[params.get("platform") ?? ""];
  if (platform) return { ...BLANK, step: 1, platformId: platform.id };
  return BLANK;
}

/** The real balance in live mode (USD, from the ledger); the demo balance otherwise. */
function WalletBalance() {
  const live = useLiveAccount();
  return <>{live ? usd(live.wallet.availableCents / 100) : money(DEMO_WALLET.balance)}</>;
}

export function NewOrderSkeleton() {
  return (
    <div className="mx-auto max-w-[90rem] px-3 pt-4 sm:px-6 sm:pt-7 lg:px-8" aria-busy="true">
      <span className="sr-only">Loading New Order…</span>
      <div className="h-24 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="h-[28rem] animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
        <div className="hidden h-96 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none xl:block" />
      </div>
    </div>
  );
}

const noopSubscribe = () => () => {};
/** The Service Finder answers kept for the "back" link (this browser only; empty on the server). */
function readFinderQuery() {
  try {
    return sessionStorage.getItem(FINDER_QUERY_KEY) ?? "";
  } catch {
    return "";
  }
}

export function NewOrder() {
  // Re-render when language, currency, time zone or date format change.
  useDisplay();
  // Published prices from the database (lib/published-prices). Ordering still opens only per service.
  usePublishedPrices();
  const params = useSearchParams();
  const hydrated = useHydrated();
  const key = ["service", "platform", "reorder", "view", "quantity", "resume", "deposit"].map((k) => params.get(k) ?? "").join("|");
  // A reorder (its past orders and edits) and the Favorites tab are made of data kept in this browser, so only they wait for it.
  // Everything else renders on the server and at first paint; favorites and recent services fill in once the browser's copy is read.
  if ((params.get("reorder") || params.get("view") === "favorites" || params.get("resume")) && !hydrated) return <NewOrderSkeleton />;
  // A new preselection (e.g. picked from the top-bar search) starts a fresh order.
  return <OrderFlow key={key} params={params} />;
}

function OrderFlow({ params }: { params: URLSearchParams }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { orders } = useDemoOrders();
  const [initial] = React.useState(() => initialState(params, orders));
  const [step, setStep] = React.useState<Step>(initial.step);
  const [platformId, setPlatformId] = React.useState<string | null>(initial.platformId);
  const [serviceId, setServiceId] = React.useState<string | null>(initial.serviceId);
  const [values, setValues] = React.useState<Values>(initial.values);
  const [touched, setTouched] = React.useState<Record<string, boolean>>(initial.touched);
  const [submitted, setSubmitted] = React.useState(false);
  const reorder = initial.reorder;
  // Coming from the Service Finder, link back to the same answers.
  const fromFinder = params.get("from") === "finder";
  const finderQuery = React.useSyncExternalStore(noopSubscribe, readFinderQuery, () => "");
  const backLink = fromFinder ? { href: finderQuery ? `${FINDER_ROUTE}?${finderQuery}` : FINDER_ROUTE, label: "Service Finder" } : { href: ROUTES.overview, label: "Overview" };
  const [initialView] = React.useState<BrowseView>(() => (params.get("view") === "favorites" ? "favorites" : "browse"));
  // Edits to a reorder are kept as a draft so a refresh doesn't lose them.
  const keepDraft = (id: string | null, next: Values) => {
    if (reorder?.order && id) saveReorderDraft(reorder.orderId, id, next);
  };
  const startFresh = () => {
    clearReorderDraft();
    router.replace(ROUTES["new-order"]);
  };
  // Set when the step changes; the next step's heading takes focus once it mounts.
  const focusPending = React.useRef(false);
  const reduceMotion = useReducedMotion();

  const platform = platformId ? PLATFORM_BY_ID[platformId] : null;
  const service = serviceId ? SERVICE_BY_ID[serviceId] : null;
  const errors = React.useMemo(() => (service ? formErrors(service, values) : {}), [service, values]);
  const formValid = Boolean(service) && Object.keys(errors).length === 0;

  const reachable = (s: Step) => s === 0 || (s === 1 && !!platform) || (s === 2 && !!service) || (s === 3 && formValid);

  const choosePlatform = (id: string) => {
    if (id !== platformId && service && service.platformId !== id) setServiceId(null);
    setPlatformId(id);
    changeStep(1);
  };

  const chooseService = (s: Service, advance = false) => {
    setPlatformId(s.platformId);
    setServiceId(s.id);
    if (s.id !== serviceId) keepDraft(s.id, values);
    if (advance) changeStep(2);
  };

  const setValue = (id: string, value: string) => {
    const next = { ...values, [id]: value };
    setValues(next);
    keepDraft(serviceId, next);
  };

  const next = () => {
    if (step === 0 && platform) changeStep(1);
    else if (step === 1 && service) changeStep(2);
    else if (step === 2 && service) {
      if (formValid) changeStep(3);
      else {
        setSubmitted(true);
        const first = CATEGORY_FIELDS[service.category].find((f) => errors[f.id]);
        if (first) document.getElementById(`field-${first.id}`)?.focus();
      }
    }
  };
  const back = () => changeStep(Math.max(0, step - 1) as Step);

  /** True once after a step change, so only the new heading takes focus. */
  const claimFocus = React.useCallback(() => {
    const pending = focusPending.current;
    focusPending.current = false;
    return pending;
  }, []);

  const changeStep = (s: Step) => {
    focusPending.current = true;
    setStep(s);
  };
  const liveAccount = useLiveAccount();
  const cryptoState = useCryptoAvailability(Boolean(liveAccount));
  const cryptoReady = Boolean(liveAccount && cryptoState.data?.open && cryptoState.data.checkoutOpen);
  const [cryptoOpen, setCryptoOpen] = React.useState(false);
  // Ordering from the wallet balance (live mode, once checkout is open).
  const checkoutOpen = Boolean(liveAccount && cryptoState.data?.checkoutOpen);
  const totalCents = service ? orderCents(service, values) : null;
  const availableCents = liveAccount?.wallet.availableCents ?? 0;
  const orderKeys = React.useRef(new Map<string, string>());
  const [placing, setPlacing] = React.useState(false);
  const [placeError, setPlaceError] = React.useState<string | null>(null);
  const placeOrder = async () => {
    if (!service) return;
    const body = orderRequestOf(service, values);
    // One key per exact order: a double click or retry can't charge twice.
    const sig = JSON.stringify(body);
    let k = orderKeys.current.get(sig);
    if (!k) {
      k = crypto.randomUUID().replace(/-/g, "");
      orderKeys.current.set(sig, k);
    }
    setPlacing(true);
    setPlaceError(null);
    try {
      const res = await api<{ order: { reference: string } }>("/api/account/orders", { method: "POST", headers: { "idempotency-key": k }, body: JSON.stringify(body) });
      clearPayDraft();
      void liveAccount?.refreshWallet();
      router.push(`/dashboard/orders?order=${encodeURIComponent(res.order.reference)}&placed=1`);
    } catch (e) {
      setPlaceError(e instanceof Error ? e.message : "Your order wasn't placed. Please try again.");
      setPlacing(false);
    }
  };

  // Short of balance: add funds with NOWPayments (at least the $10 minimum), keeping this order safe meanwhile.
  const methods = useMethodReadiness(Boolean(liveAccount));
  const nowpayOn = Boolean(methods.methods?.some((m) => m.id === "nowpayments" && m.acceptingRequests));
  const shortCents = totalCents !== null ? Math.max(0, totalCents - availableCents) : 0;
  const topUpCents = shortCents > 0 ? Math.max(1_000, Math.ceil(shortCents / 100) * 100) : 0;
  const [autoPlace, setAutoPlace] = React.useState(initial.resume?.autoPlace ?? true);
  const topUpKeys = React.useRef(new Map<number, string>());
  const [startingTopUp, setStartingTopUp] = React.useState(false);
  const [topUpError, setTopUpError] = React.useState<string | null>(null);
  const startTopUp = async () => {
    if (!service || !topUpCents || startingTopUp) return;
    let k = topUpKeys.current.get(topUpCents);
    if (!k) {
      k = crypto.randomUUID().replace(/-/g, "");
      topUpKeys.current.set(topUpCents, k);
    }
    setStartingTopUp(true);
    setTopUpError(null);
    savePayDraft({ serviceId: service.id, values, autoPlace, at: Date.now() });
    try {
      const res = await api<{ reference: string; payUrl: string }>("/api/account/deposits/nowpayments", { method: "POST", headers: { "idempotency-key": k }, body: JSON.stringify({ amountCents: topUpCents, returnTo: "order" }) });
      savePayDraft({ serviceId: service.id, values, autoPlace, deposit: res.reference, at: Date.now() });
      window.location.assign(res.payUrl);
    } catch (e) {
      setTopUpError(e instanceof Error ? e.message : "The checkout couldn't be opened. Please try again.");
      setStartingTopUp(false);
    }
  };

  // Back from NOWPayments: follow the deposit; once it's credited, place the order (if the customer asked) or let them.
  const resumeRef = initial.resume?.deposit ?? null;
  const [resumeDeposit, setResumeDeposit] = React.useState<{ status: string; payUrl: string | null; reason: string | null } | null>(null);
  const autoPlaced = React.useRef(false);
  // The latest order and choice, for the payment check that runs outside render.
  const placeRef = React.useRef(placeOrder);
  const autoRef = React.useRef(autoPlace);
  React.useEffect(() => {
    placeRef.current = placeOrder;
    autoRef.current = autoPlace;
  });
  React.useEffect(() => {
    if (!resumeRef || !liveAccount) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const { deposit: d } = await api<{ deposit: { status: string; payUrl?: string | null; statusReason: string | null } }>(`/api/account/deposits/${resumeRef}`);
        if (stop) return;
        setResumeDeposit({ status: d.status, payUrl: d.payUrl ?? null, reason: d.statusReason });
        if (d.status === "credited") {
          await liveAccount.refreshWallet();
          return;
        }
        if (["created", "awaiting_payment", "settling", "settled", "under_review"].includes(d.status)) timer = setTimeout(load, 8_000);
      } catch {
        if (!stop) timer = setTimeout(load, 15_000);
      }
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [resumeRef, liveAccount]);

  // Place the order by itself once the top-up is credited AND the refreshed balance covers it (if the customer asked).
  const credited = resumeDeposit?.status === "credited";
  const covered = totalCents !== null && availableCents >= totalCents;
  React.useEffect(() => {
    if (!credited || !covered || !autoRef.current || autoPlaced.current) return;
    autoPlaced.current = true;
    queueMicrotask(() => void placeRef.current());
  }, [credited, covered]);

  const ctx: FlowContext = {
    crypto: { state: cryptoState, ready: cryptoReady, open: cryptoOpen, setOpen: setCryptoOpen },
    pay: {
      nowpayOn,
      shortCents,
      topUpCents,
      autoPlace,
      setAutoPlace,
      start: startTopUp,
      starting: startingTopUp,
      error: topUpError,
      resume: resumeRef ? { reference: resumeRef, status: resumeDeposit?.status ?? null, payUrl: resumeDeposit?.payUrl ?? null, reason: resumeDeposit?.reason ?? null } : null,
    },
    balance: {
      live: Boolean(liveAccount),
      checkoutOpen,
      availableCents,
      totalCents,
      enough: totalCents !== null && availableCents >= totalCents,
      place: placeOrder,
      placing,
      error: placeError,
    },
    claimFocus,
    step,
    platform,
    service,
    values,
    errors,
    showError: (id) => Boolean(errors[id] && (submitted || touched[id])),
    setValue,
    touch: (id) => setTouched((t) => ({ ...t, [id]: true })),
    choosePlatform,
    chooseService,
    goTo: (s) => reachable(s) && changeStep(s),
    next,
    back,
    formValid,
    reorder,
    initialView,
  };

  return (
    // The server paints this page before its script has loaded. Until then taps and typing would be lost
    // (nothing is listening yet), so it's inert for that moment; it becomes interactive the instant it's ready.
    <>
    {/* Says so while it waits (an inert page is hidden from assistive tech and looks ready). It sits in the page's top padding,
        out of the flow, so it moves nothing, and it's gone the moment the page is ready. */}
    <div className="relative mx-auto max-w-[90rem]">
      <p role="status" className="pointer-events-none absolute end-3 top-0.5 text-[0.7rem] leading-4 text-muted-foreground sm:end-6 sm:top-1 lg:end-8">
        {hydrated ? null : "Getting ready…"}
      </p>
    </div>
    <div inert={!hydrated} aria-busy={!hydrated || undefined} className="mx-auto max-w-[90rem] px-3 pt-4 pb-6 sm:px-6 sm:pt-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <Link
            href={backLink.href}
            className="inline-flex items-center gap-1.5 rounded-full text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          >
            <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden /> {backLink.label}
          </Link>
          <div className="mt-1.5 flex items-center gap-1.5">
            <h1 className="font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">New Order</h1>
            <TourHelpButton tour="new-order" />
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">Pick a service, add your link, and check out. It takes about a minute.</p>
        </div>
      </header>

      <Stepper ctx={ctx} reachable={reachable} />

      <div className={cn("mt-4 grid grid-cols-1 items-start gap-5 sm:mt-5 xl:gap-6", step >= 2 && "xl:grid-cols-[minmax(0,1fr)_21rem]")}>
        <section aria-labelledby="step-title" className="min-w-0">
          {reorder ? <ReorderBanner ctx={ctx} reorder={reorder} onStartFresh={startFresh} /> : null}
          {initial.aiDraft && serviceId === initial.serviceId ? <AiDraftNotice /> : null}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {step === 0 ? <PlatformStep ctx={ctx} /> : null}
              {step === 1 && platform ? <ServiceStep ctx={ctx} platform={platform} /> : null}
              {step === 2 && service ? <ConfigureStep ctx={ctx} service={service} /> : null}
              {step === 3 && service ? <ReviewStep ctx={ctx} service={service} /> : null}
            </motion.div>
          </AnimatePresence>
          {/* Phones and tablets: the summary card (and its promise) is hidden, so show the promise under the step. */}
          {step === 3 ? <OrderPromise className="mt-4 px-1 xl:hidden" /> : null}
        </section>

        {step >= 2 ? (
          <aside className="sticky top-20 hidden xl:block" aria-label="Order summary">
            <SummaryCard ctx={ctx} />
          </aside>
        ) : null}
      </div>

      {/* Choosing is one tap, so the bar appears once there's something to continue with. */}
      {step >= 2 ? <MobileActionBar ctx={ctx} /> : null}
    </div>
    </>
  );
}

interface FlowContext {
  claimFocus: () => boolean;
  step: Step;
  platform: Platform | null;
  service: Service | null;
  values: Values;
  errors: Record<string, string>;
  showError: (id: string) => boolean;
  setValue: (id: string, value: string) => void;
  touch: (id: string) => void;
  choosePlatform: (id: string) => void;
  chooseService: (s: Service, advance?: boolean) => void;
  goTo: (s: Step) => void;
  next: () => void;
  back: () => void;
  formValid: boolean;
  reorder: ReorderInfo | null;
  /** Which list the platform step opens on. */
  initialView: BrowseView;
  /** PAY-CRYPTO: paying for this order with crypto (live mode, when crypto payments and ordering are both open). */
  crypto: { state: ReturnType<typeof useCryptoAvailability>; ready: boolean; open: boolean; setOpen: (open: boolean) => void };
  /** Topping up with NOWPayments for this order, and following that payment after the customer comes back. */
  pay: {
    nowpayOn: boolean;
    shortCents: number;
    topUpCents: number;
    autoPlace: boolean;
    setAutoPlace: (v: boolean) => void;
    start: () => void;
    starting: boolean;
    error: string | null;
    resume: { reference: string; status: string | null; payUrl: string | null; reason: string | null } | null;
  };
  /** Paying from the wallet balance once checkout is open (live mode). */
  balance: { live: boolean; checkoutOpen: boolean; availableCents: number; totalCents: number | null; enough: boolean; place: () => void; placing: boolean; error: string | null };
}

type StepProps = { ctx: FlowContext };

/* -------------------------------------------------------------------------- */
/*  Reorder                                                                   */
/* -------------------------------------------------------------------------- */

/** Shown when the order was prepared by the Smart Order Assistant (AI-05). Informational only. */
function AiDraftNotice() {
  return (
    <div role="note" aria-label="Prepared with Smart Order Assistant" className="mb-4 flex items-start gap-3 rounded-2xl border border-primary/25 bg-secondary/40 p-3.5 sm:mb-5 sm:p-4 dark:bg-secondary/25">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
        <ShieldCheck className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Prepared with Smart Order Assistant</p>
        <p className="mt-0.5 text-[0.8rem] leading-relaxed text-muted-foreground">
          The service and quantity are filled in from your draft. Add the remaining details and check everything — nothing is ordered or charged until you confirm on the Review step.
        </p>
      </div>
    </div>
  );
}

function ReorderBanner({ ctx, reorder, onStartFresh }: { ctx: FlowContext; reorder: ReorderInfo; onStartFresh: () => void }) {
  const { order } = reorder;
  const editable = reorder.copied && Boolean(ctx.service);
  const notice = (reorder.resolvedBy === "service" ? !ctx.service : !ctx.formValid) ? reorder.notice : null;
  return (
    <div
      role="region"
      aria-label="Reorder"
      className={cn(
        "mb-4 flex items-start gap-3 rounded-2xl border p-3.5 sm:mb-5 sm:p-4",
        order ? "border-primary/25 bg-secondary/40 dark:bg-secondary/25" : "border-soon/30 bg-soon-soft/50",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl",
          order ? "bg-primary text-primary-foreground" : "bg-soon-soft text-soon",
        )}
        aria-hidden
      >
        {order ? <Repeat className="size-4" /> : <TriangleAlert className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        {order ? (
          <p className="text-sm font-semibold">
            Reordering from{" "}
            <Link
              href={ordersHref({ order: order.id })}
              className="font-mono text-[0.82rem] text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
            >
              {order.id}
            </Link>
          </p>
        ) : (
          <p className="text-sm font-semibold">Order not found</p>
        )}
        {editable ? (
          <p className="mt-0.5 text-[0.8rem] leading-relaxed text-muted-foreground">
            {reorder.restored ? "Your draft was restored. " : "Service, link and quantity are copied from that order. "}
            Review or change anything before placing it. Pricing comes from the current catalog, not your previous order.
          </p>
        ) : null}
        {notice ? (
          <p role="status" className={cn("flex items-start gap-1.5 text-[0.8rem] font-medium", order ? "mt-2 text-soon" : "mt-0.5 text-muted-foreground")}>
            {order ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : null}
            {notice}
          </p>
        ) : null}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {editable && ctx.step === 3 ? (
            <button
              type="button"
              onClick={() => ctx.goTo(2)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold transition-colors hover:border-primary/40 hover:text-primary focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
            >
              <Pencil className="size-3.5" aria-hidden /> Edit Order Details
            </button>
          ) : null}
          <button
            type="button"
            onClick={onStartFresh}
            className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          >
            <X className="size-3.5" aria-hidden /> Start a fresh order
          </button>
        </div>
      </div>
      <DemoTag className="hidden shrink-0 text-muted-foreground sm:inline-flex">Draft</DemoTag>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Stepper                                                                   */
/* -------------------------------------------------------------------------- */

function Stepper({ ctx, reachable }: { ctx: FlowContext; reachable: (s: Step) => boolean }) {
  const current = visibleOf(ctx.step);
  // Each visible step and the internal step it opens.
  const target = (v: number): Step => (v === 0 ? (ctx.platform ? 1 : 0) : ((v + 1) as Step));
  const detail = [ctx.service?.name ?? ctx.platform?.name ?? null, ctx.formValid ? "Details added" : null, null];
  const stepLabel = (v: number) => `Step ${v + 1}: ${VISIBLE_STEPS[v]}${v < current ? ", completed" : v === current ? ", current step" : ""}`;

  return (
    <nav aria-label="Order progress" className="mt-4 sm:mt-5">
      <ol className="grid grid-cols-3 gap-1 rounded-2xl border bg-card p-1.5 shadow-soft">
        {VISIBLE_STEPS.map((label, v) => {
          const on = v === current;
          const done = v < current;
          const canGo = !on && reachable(target(v));
          return (
            <li key={label} className="min-w-0">
              <button
                type="button"
                onClick={() => ctx.goTo(target(v))}
                disabled={!canGo}
                aria-current={on ? "step" : undefined}
                aria-label={stepLabel(v)}
                className={cn(
                  "flex w-full min-w-0 flex-col items-center gap-1 rounded-xl px-1.5 py-2 text-center transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none sm:flex-row sm:gap-2.5 sm:px-3 sm:text-start",
                  on && "bg-secondary/70 dark:bg-secondary/40",
                  canGo ? "hover:bg-muted" : "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full text-[0.78rem] font-bold tabular-nums transition-colors duration-300",
                    on && "bg-primary text-primary-foreground",
                    done && "bg-primary/12 text-primary dark:bg-primary/25",
                    !on && !done && "border bg-card text-muted-foreground",
                  )}
                  aria-hidden
                >
                  {done ? <Check className="size-3.5" strokeWidth={3} /> : v + 1}
                </span>
                <span className="w-full min-w-0" aria-hidden>
                  <span className={cn("block truncate text-xs leading-tight font-semibold sm:text-sm", !on && !done && "text-muted-foreground")}>{label}</span>
                  <span className="hidden truncate text-[0.72rem] leading-tight text-muted-foreground sm:block">{done ? detail[v] : on ? "In progress" : "Next"}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/*  Shared bits                                                               */
/* -------------------------------------------------------------------------- */

function StepHeading({
  ctx,
  title,
  description,
  action,
}: {
  ctx: FlowContext;
  title: string;
  description: React.ReactNode;
  action?: React.ReactNode;
}) {
  const ref = React.useRef<HTMLHeadingElement>(null);
  const { claimFocus } = ctx;

  // Land keyboard and screen-reader users on the new step.
  React.useEffect(() => {
    if (!claimFocus()) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    ref.current?.focus({ preventScroll: true });
  }, [claimFocus]);

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h2 id="step-title" ref={ref} tabIndex={-1} className="font-heading text-lg font-bold tracking-tight outline-none sm:text-xl">
          {title}
        </h2>
        <div className="mt-0.5 text-sm text-muted-foreground">{description}</div>
      </div>
      {action}
    </div>
  );
}

function SearchField({
  id,
  value,
  onChange,
  placeholder,
  label,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 start-3.5 size-[1.05rem] -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        className="h-11 w-full scroll-mt-24 scroll-mb-36 rounded-xl border bg-card pe-11 ps-10 text-[0.92rem] shadow-xs transition-colors outline-none placeholder:text-muted-foreground hover:border-foreground/20 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute top-1/2 end-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          aria-label="Clear search"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function Empty({ title, hint, onReset, resetLabel = "Clear search" }: { title: string; hint: string; onReset: () => void; resetLabel?: string }) {
  return (
    <div className="rounded-2xl border border-dashed px-6 py-10 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
        <SearchX className="size-5" aria-hidden />
      </span>
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      <button type="button" onClick={onReset} className={cn(dashButton.ghost, "mt-2 h-9")}>
        {resetLabel}
      </button>
    </div>
  );
}

function PricingPending({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 text-[0.7rem] font-semibold whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      <Clock3 className="size-3" strokeWidth={2.5} aria-hidden />
      Pricing pending
    </span>
  );
}

/** A small uppercase label above a group of options. */
function GroupLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("flex items-center gap-1.5 text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase", className)}>{children}</p>;
}

const chipClass =
  "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm font-medium whitespace-nowrap transition-colors hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none sm:h-9";
const chipOnClass = "border-foreground bg-foreground text-background hover:border-foreground";

/* -------------------------------------------------------------------------- */
/*  Step 1 · Platform                                                         */
/* -------------------------------------------------------------------------- */

const SERVICE_COUNT = Object.fromEntries(PLATFORMS.map((p) => [p.id, SERVICES.filter((s) => s.platformId === p.id).length]));

/** Favorites first, in the order they were when the list opened, so cards don't jump when a heart is toggled. */
function useFavoritesFirst() {
  const favorites = useFavorites();
  const hydrated = useHydrated();
  // Pinned once, the moment this browser's favorites are first known (the server renders without them).
  const [pinned, setPinned] = React.useState<Set<string> | null>(null);
  if (hydrated && pinned === null) setPinned(new Set(favorites.ids));
  return React.useCallback(
    (list: Service[]) => (pinned?.size ? [...list].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id))) : list),
    [pinned],
  );
}

/** Services from this account's own orders, newest first. Empty for accounts without orders. */
function useRecentServices(limit = 4) {
  const { orders } = useDemoOrders();
  return React.useMemo(() => {
    const seen = new Set<string>();
    const list: Service[] = [];
    for (const o of orders) {
      const s = SERVICE_BY_ID[o.serviceId];
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      list.push(s);
      if (list.length === limit) break;
    }
    return list;
  }, [orders, limit]);
}

function FavoritesEmpty({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed px-6 py-10 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-xl bg-secondary text-primary">
        <Heart className="size-5" aria-hidden />
      </span>
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{hint}</p>
      {action}
    </div>
  );
}

/** Opens the AI Service Finder: shown beside the step title. */
function FinderLink() {
  return (
    <Link
      href={FINDER_ROUTE}
      className="group inline-flex h-10 items-center gap-2 rounded-full border border-primary/25 bg-secondary/60 ps-1.5 pe-3.5 text-sm font-semibold text-secondary-foreground transition-colors hover:border-primary/45 hover:bg-secondary focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none dark:bg-primary/15"
    >
      <span className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden>
        <Compass className="size-3.5 transition-transform duration-300 group-hover:-rotate-[25deg] motion-reduce:transition-none" />
      </span>
      Not sure? Find my service
    </Link>
  );
}

/** One row of quick service shortcuts; scrolls sideways on phones. */
function QuickRow({ label, services, onPick, tag }: { label: React.ReactNode; services: Service[]; onPick: (s: Service) => void; tag?: React.ReactNode }) {
  if (!services.length) return null;
  return (
    <div>
      <GroupLabel>
        {label}
        {tag}
      </GroupLabel>
      <ul className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
        {services.map((s) => {
          const p = PLATFORM_BY_ID[s.platformId];
          return (
            <li key={s.id} className="shrink-0">
              <button
                type="button"
                onClick={() => onPick(s)}
                className="inline-flex h-10 items-center gap-2 rounded-full border bg-card ps-1.5 pe-3.5 text-sm font-medium whitespace-nowrap transition-[border-color,background-color] hover:border-primary/40 hover:bg-secondary/40 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none sm:h-9"
              >
                <span className="grid size-7 place-items-center rounded-full sm:size-6" style={{ backgroundColor: p.color, color: p.ink }} aria-hidden>
                  <PlatformIcon icon={p.icon} className="size-3.5" />
                </span>
                {s.name}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlatformStep({ ctx }: StepProps) {
  const [query, setQuery] = React.useState("");
  const [view, setView] = React.useState<BrowseView>(ctx.initialView);
  const favorites = useFavorites();
  const favoritesFirst = useFavoritesFirst();
  const recent = useRecentServices();
  const live = useLiveAccount();
  const q = query.trim().toLowerCase();
  const browsing = view === "browse";
  const platforms = !browsing
    ? []
    : q
      ? PLATFORMS.filter((p) => [p.name, p.short, ...p.aliases].some((t) => t.toLowerCase().includes(q)))
      : PLATFORMS;
  const services = browsing && q ? favoritesFirst(SERVICES.filter((s) => matchesQuery(s, q))) : [];
  const saved = favorites.ids.map((id) => SERVICE_BY_ID[id]).filter((s): s is Service => Boolean(s));
  const savedShown = saved.filter((s) => matchesQuery(s, q));
  const pick = (s: Service) => ctx.chooseService(s, true);

  return (
    <Panel className="@container p-4 sm:p-6">
      <StepHeading ctx={ctx} title="What would you like to grow?" description="Tap a platform, or search for any service." action={<FinderLink />} />

      <div className="mt-4">
        <SearchField
          id="platform-search"
          label={browsing ? "Search platforms or services" : "Search your favorites"}
          value={query}
          onChange={setQuery}
          placeholder={browsing ? "Try “Instagram followers” or “YouTube views”" : "Search your favorites"}
        />
      </div>
      {!browsing ? (
        <button type="button" onClick={() => setView("browse")} className={cn(dashButton.ghost, "mt-2 h-9 px-2")}>
          <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden /> Show all platforms
        </button>
      ) : null}

      {!browsing ? (
        <div className="mt-5">
          {savedShown.length ? (
            <ServiceList label="Favorite services">
              {savedShown.map((s) => (
                <li key={s.id}>
                  <ServiceRow service={s} showPlatform onSelect={() => pick(s)} />
                </li>
              ))}
            </ServiceList>
          ) : saved.length ? (
            <Empty title={`No favorites match “${query.trim()}”`} hint="Try another word." onReset={() => setQuery("")} />
          ) : (
            <FavoritesEmpty
              title="Your favorites will appear here."
              hint="Save services you use often for faster ordering."
              action={
                <button type="button" onClick={() => setView("browse")} className={cn(dashButton.primary, "mt-4 px-4")}>
                  Explore Services <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
                </button>
              }
            />
          )}
        </div>
      ) : null}

      {browsing && !q ? (
        <div className="mt-5 space-y-4">
          <QuickRow
            label={<><History className="size-3.5" aria-hidden /> Recently used</>}
            tag={live ? null : <DemoTag className="ms-1 h-4 px-1.5 text-[0.55rem] text-muted-foreground" />}
            services={recent}
            onPick={pick}
          />
          <QuickRow label={<><Heart className="size-3.5" aria-hidden /> Favorites</>} services={saved.slice(0, 6)} onPick={pick} />
        </div>
      ) : null}

      {platforms.length ? (
        <>
          <GroupLabel className={q ? "mt-5" : "mt-6"}>{q ? "Platforms" : "Platforms"}</GroupLabel>
          {/* Columns follow the panel width, so they adapt when the summary or sidebar takes space */}
          <ul className="mt-2 grid grid-cols-3 gap-2 @xl:grid-cols-4 @3xl:grid-cols-5 @3xl:gap-2.5">
            {platforms.map((p) => (
              <li key={p.id}>
                <PlatformCard platform={p} selected={ctx.platform?.id === p.id} onSelect={() => ctx.choosePlatform(p.id)} />
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {q && services.length ? (
        <>
          <GroupLabel className="mt-6">
            Services · {services.length} match{services.length === 1 ? "" : "es"}
          </GroupLabel>
          <ServiceList className="mt-2">
            {services.slice(0, 8).map((s) => (
              <li key={s.id}>
                <ServiceRow service={s} showPlatform onSelect={() => pick(s)} />
              </li>
            ))}
          </ServiceList>
          {services.length > 8 ? <p className="mt-3 text-xs text-muted-foreground">Showing 8 of {services.length}. Add a word to narrow it down.</p> : null}
        </>
      ) : null}

      {browsing && q && !platforms.length && !services.length ? (
        <div className="mt-6">
          <Empty title={`Nothing matches “${query.trim()}”`} hint="Try a platform name or a service like “followers”." onReset={() => setQuery("")} />
        </div>
      ) : null}
    </Panel>
  );
}

function PlatformCard({ platform, selected, onSelect }: { platform: Platform; selected: boolean; onSelect: () => void }) {
  const total = SERVICE_COUNT[platform.id];
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${platform.name}, ${total} service${total === 1 ? "" : "s"}`}
      className={cn(
        "group relative flex h-full w-full flex-col items-center gap-2 rounded-xl border bg-card px-1.5 pt-3 pb-2.5 text-center transition-[border-color,box-shadow,translate,background-color] duration-200 hover:-translate-y-px hover:border-primary/35 hover:shadow-soft focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none active:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:pt-3.5",
        selected && "border-primary bg-secondary/50 ring-1 ring-primary hover:border-primary dark:bg-secondary/30",
      )}
    >
      <PlatformTile
        platform={platform}
        size="md"
        className="size-10 rounded-xl transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
      />
      <span className="w-full min-w-0" aria-hidden>
        <span className="block truncate text-[0.82rem] leading-tight font-semibold sm:text-sm">{platform.short}</span>
        <span className="mt-0.5 block text-[0.7rem] text-muted-foreground tabular-nums">{total} services</span>
      </span>
      {selected ? (
        <span className="absolute end-1.5 top-1.5 grid size-4.5 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden>
          <Check className="size-3" strokeWidth={3.5} />
        </span>
      ) : null}
    </button>
  );
}

function ServiceList({ children, label, className }: { children: React.ReactNode; label?: string; className?: string }) {
  return (
    <ul className={cn("divide-y overflow-hidden rounded-xl border", className)} aria-label={label}>
      {children}
    </ul>
  );
}

/**
 * One service as a compact row. With `onConfirm` it's a selectable option (Step 2);
 * otherwise picking it goes straight to the details.
 */
function ServiceRow({
  service,
  selected = false,
  showPlatform,
  onSelect,
  onConfirm,
}: {
  service: Service;
  selected?: boolean;
  showPlatform?: boolean;
  onSelect: () => void;
  onConfirm?: () => void;
}) {
  const p = PLATFORM_BY_ID[service.platformId];
  const Icon = CATEGORY_ICONS[service.category];
  const price = pricing(service, {});
  const option = Boolean(onConfirm);
  // Most services need just a link and a quantity; only list requirements when there's more to it.
  const needs = requirementsOf(service);
  const unusual = needs.some((r) => r !== "Link" && r !== "Quantity");
  return (
    <div className={cn("group/row relative transition-colors", selected ? "bg-secondary/60 dark:bg-secondary/30" : "hover:bg-muted/50")}>
      {selected ? <span className="absolute inset-y-0 start-0 w-0.5 bg-primary" aria-hidden /> : null}
      <button
        type="button"
        aria-pressed={option ? selected : undefined}
        onClick={onSelect}
        onDoubleClick={onConfirm}
        className={cn(
          "flex w-full min-w-0 items-center gap-3 py-3 ps-3 text-start focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none focus-visible:ring-inset sm:ps-4",
          option ? "pe-12" : "pe-3",
          selected && "sm:pe-36",
        )}
      >
        {showPlatform ? (
          <PlatformTile platform={p} size="sm" className="size-9 rounded-lg" />
        ) : (
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg transition-colors",
              selected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground/75",
            )}
            title={CATEGORY_META[service.category].label}
          >
            {selected ? <Check className="size-4" strokeWidth={3} aria-hidden /> : <Icon className="size-4" aria-hidden />}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm leading-snug font-semibold sm:block sm:truncate">{service.name}</span>
          <span className="mt-0.5 line-clamp-1 text-xs leading-snug text-muted-foreground">
            {price ? <span className="font-semibold text-foreground sm:hidden">{price.unit}</span> : null}
            <span className={cn(price && "hidden sm:inline")}>{showPlatform ? `${p.short} · ${CATEGORY_META[service.category].label}` : service.description}</span>
          </span>
          {option ? (
            <span className={cn("mt-1.5 flex-wrap items-center gap-1", unusual ? "hidden sm:flex" : "sr-only")}>
              <span className="sr-only">You&apos;ll provide:</span>
              {needs.map((r) => (
                <span key={r} className="rounded-md bg-muted px-1.5 py-0.5 text-[0.68rem] font-medium text-muted-foreground">
                  {r}
                </span>
              ))}
            </span>
          ) : null}
        </span>
        {price ? <span className="hidden shrink-0 text-xs font-semibold tabular-nums sm:inline">{price.unit}</span> : <span className="sr-only">. Pricing pending.</span>}
        {/* Room for the favorite button, which sits over the row */}
        {!option ? <span className="w-8 shrink-0" aria-hidden /> : null}
        {!option ? <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/row:translate-x-0.5 group-hover/row:text-primary rtl:-scale-x-100" aria-hidden /> : null}
      </button>
      {selected && onConfirm ? (
        <button
          type="button"
          onClick={onConfirm}
          className="absolute top-1/2 end-12 hidden h-8 -translate-y-1/2 items-center gap-1 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none sm:inline-flex"
        >
          Continue <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
        </button>
      ) : null}
      <FavoriteButton service={service} className={cn("absolute top-1/2 -translate-y-1/2", option ? "end-2" : "end-10")} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Step 2 · Service                                                          */
/* -------------------------------------------------------------------------- */

/** Every platform as one scrolling row, so switching is a single tap (no step back). */
function PlatformBar({ ctx, platform }: { ctx: FlowContext; platform: Platform }) {
  const selected = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);
  return (
    <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Platform">
      {PLATFORMS.map((p) => {
        const on = p.id === platform.id;
        return (
          <button
            key={p.id}
            ref={on ? selected : undefined}
            type="button"
            aria-pressed={on}
            onClick={() => !on && ctx.choosePlatform(p.id)}
            className={cn(chipClass, "ps-1.5", on && "border-primary bg-secondary/70 text-foreground ring-1 ring-primary hover:border-primary dark:bg-secondary/40")}
          >
            <span className="grid size-7 place-items-center rounded-full sm:size-6" style={{ backgroundColor: p.color, color: p.ink }} aria-hidden>
              <PlatformIcon icon={p.icon} className="size-3.5" />
            </span>
            {p.short}
          </button>
        );
      })}
    </div>
  );
}

function ServiceStep({ ctx, platform }: StepProps & { platform: Platform }) {
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<ServiceCategory | "all" | "favorites">("all");
  const favorites = useFavorites();
  const favoritesFirst = useFavoritesFirst();
  const all = React.useMemo(() => favoritesFirst(SERVICES.filter((s) => s.platformId === platform.id)), [platform.id, favoritesFirst]);
  const categories = CATEGORY_ORDER.filter((c) => all.some((s) => s.category === c));
  const favoriteCount = all.filter((s) => favorites.has.has(s.id)).length;
  const inCategory = (s: Service) =>
    category === "all" || (category === "favorites" ? favorites.has.has(s.id) : s.category === category);
  const list = all.filter((s) => inCategory(s) && matchesQuery(s, query));

  return (
    <Panel className="p-4 sm:p-6">
      <StepHeading ctx={ctx} title={`What do you need on ${platform.name}?`} description="Tap a service to continue." action={<FinderLink />} />

      <PlatformBar ctx={ctx} platform={platform} />

      <div className="mt-3">
        <SearchField
          id="service-search"
          label={`Search ${platform.name} services`}
          value={query}
          onChange={setQuery}
          placeholder={`Search ${platform.name} services`}
        />
      </div>

      {categories.length > 1 ? (
        <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by type">
          <button type="button" aria-pressed={category === "all"} onClick={() => setCategory("all")} className={cn(chipClass, category === "all" && chipOnClass)}>
            All <span className="text-xs opacity-60">{all.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={category === "favorites"}
            onClick={() => setCategory(category === "favorites" ? "all" : "favorites")}
            className={cn(chipClass, category === "favorites" && chipOnClass)}
          >
            <Heart className={cn("size-3.5", favoriteCount && "fill-current", category !== "favorites" && favoriteCount && "text-primary")} aria-hidden />
            Favorites
            <span className="text-xs opacity-60">{favoriteCount}</span>
          </button>
          {categories.map((c) => {
            const Icon = CATEGORY_ICONS[c];
            const on = category === c;
            return (
              <button key={c} type="button" aria-pressed={on} onClick={() => setCategory(on ? "all" : c)} className={cn(chipClass, on && chipOnClass)}>
                <Icon className="size-3.5" aria-hidden />
                {CATEGORY_META[c].short}
                <span className="text-xs opacity-60">{all.filter((s) => s.category === c).length}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {list.length && list.every((s) => !s.price) ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Clock3 className="size-3.5 shrink-0" aria-hidden />
          Pricing for these services is pending verification. You can still set up your order.
        </p>
      ) : null}

      {list.length ? (
        <ServiceList className="mt-3" label={`${platform.name} services`}>
          {list.map((s) => (
            <li key={s.id}>
              <ServiceRow service={s} selected={ctx.service?.id === s.id} onSelect={() => ctx.chooseService(s, true)} />
            </li>
          ))}
        </ServiceList>
      ) : category === "favorites" && !query.trim() ? (
        <div className="mt-4">
          <FavoritesEmpty
            title={`No ${platform.short} favorites yet`}
            hint="Tap the heart on a service to save it here for faster ordering."
            action={
              <button type="button" onClick={() => setCategory("all")} className={cn(dashButton.ghost, "mt-3 h-9")}>
                Show all services
              </button>
            }
          />
        </div>
      ) : (
        <div className="mt-4">
          <Empty
            title="No services match"
            hint="Try another word or show every type."
            resetLabel="Clear filters"
            onReset={() => {
              setQuery("");
              setCategory("all");
            }}
          />
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */
/*  Step 3 · Configure                                                        */
/* -------------------------------------------------------------------------- */

/** The chosen service as a compact strip, with a way back to change it. */
function ServiceStrip({ ctx, service }: { ctx: FlowContext; service: Service }) {
  const platform = PLATFORM_BY_ID[service.platformId];
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-muted/40 p-2.5 sm:p-3">
      <PlatformTile platform={platform} size="md" className="size-10 rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm leading-snug font-semibold sm:truncate">{service.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {platform.short} · {CATEGORY_META[service.category].short}
        </p>
      </div>
      <FavoriteButton service={service} />
      <button type="button" onClick={() => ctx.goTo(1)} className={cn(dashButton.ghost, "h-9 shrink-0 px-2.5")}>
        Change
      </button>
    </div>
  );
}

function ConfigureStep({ ctx, service }: StepProps & { service: Service }) {
  const platform = PLATFORM_BY_ID[service.platformId];
  const fields = CATEGORY_FIELDS[service.category];
  const visibleErrors = fields.filter((f) => ctx.showError(f.id));

  return (
    <Panel className="p-4 sm:p-6">
      <StepHeading ctx={ctx} title="Add your details" description={fields.some((f) => f.kind === "quantity") ? "Paste your link and choose how many. That's all we need." : "Only what this service needs. Required fields are marked."} />

      <div className="mt-4">
        <ServiceStrip ctx={ctx} service={service} />
      </div>

      {visibleErrors.length > 1 ? (
        <div role="alert" className="mt-4 flex gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <p>
            <span className="font-semibold">Please fix {visibleErrors.length} fields</span>{" "}
            <span className="text-muted-foreground">before reviewing your order.</span>
          </p>
        </div>
      ) : null}

      <form
        noValidate
        className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          ctx.next();
        }}
      >
        {fields.map((f) => (
          <FormField key={f.id} field={f} ctx={ctx} service={service} platform={platform} />
        ))}
        <button type="submit" className="sr-only">
          Review order
        </button>
      </form>

      <GoodToKnow service={service} className="mt-6" />
    </Panel>
  );
}

const QUANTITY_PRESETS = [100, 500, 1000, 5000];

const inputClass =
  "w-full scroll-mt-24 scroll-mb-36 rounded-xl border bg-card px-3.5 text-[0.95rem] shadow-xs transition-colors outline-none placeholder:text-muted-foreground/70 hover:border-foreground/20 focus-visible:border-primary/60 focus-visible:ring-3 focus-visible:ring-primary/15 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/15";

function FormField({ field, ctx, service, platform }: { field: OrderField; ctx: FlowContext; service: Service; platform: Platform }) {
  const id = `field-${field.id}`;
  const value = ctx.values[field.id] ?? "";
  const error = ctx.showError(field.id) ? ctx.errors[field.id] : null;
  const warning = error ? null : fieldWarning(field, value, platform);
  const describedBy = [field.help && field.kind !== "quantity" && `${id}-help`, (error || warning) && `${id}-msg`].filter(Boolean).join(" ") || undefined;
  const wide = field.kind === "textarea" || field.kind === "link" || field.kind === "consent" || field.kind === "text" || field.kind === "quantity";
  const [noteOpen, setNoteOpen] = React.useState(false);
  const common = {
    id,
    name: field.id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    "aria-required": field.required || undefined,
    onBlur: () => ctx.touch(field.id),
  } as const;

  if (field.kind === "textarea" && !field.required && !value && !noteOpen) {
    return (
      <div className="sm:col-span-2">
        <button type="button" onClick={() => setNoteOpen(true)} className={cn(dashButton.ghost, "-ms-2 h-9 gap-1.5 px-2 text-sm")}>
          <Pencil className="size-3.5" aria-hidden /> Add a note for our team <span className="font-normal text-muted-foreground">(optional)</span>
        </button>
      </div>
    );
  }

  if (field.kind === "consent") {
    return (
      <div className="sm:col-span-2">
        <label
          htmlFor={id}
          className={cn(
            "flex cursor-pointer items-start gap-3 rounded-2xl border bg-card p-3.5 text-sm transition-colors hover:border-foreground/20",
            value && "border-primary/50 bg-secondary/30",
            error && "border-destructive",
          )}
        >
          <input
            {...common}
            type="checkbox"
            checked={value === "yes"}
            onChange={(e) => {
              ctx.setValue(field.id, e.target.checked ? "yes" : "");
              ctx.touch(field.id);
            }}
            className="mt-0.5 size-4 shrink-0 scroll-mb-36 accent-[var(--primary)]"
          />
          <span className="leading-relaxed">{field.label}</span>
        </label>
        <FieldMessage id={`${id}-msg`} error={error} warning={null} />
      </div>
    );
  }

  const control = (() => {
    switch (field.kind) {
      case "textarea":
        return (
          <textarea
            {...common}
            autoFocus={noteOpen && !value}
            rows={3}
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => ctx.setValue(field.id, e.target.value)}
            className={cn(inputClass, "min-h-24 resize-y py-3 leading-relaxed")}
          />
        );
      case "select":
        return (
          <div className="relative">
            <Select
              {...common}
              value={value}
              onChange={(e) => {
                ctx.setValue(field.id, e.target.value);
                ctx.touch(field.id);
              }}
              className={cn(inputClass, "h-12 appearance-none pe-10", !value && "text-muted-foreground")}
            >
              <option value="">Select…</option>
              {field.options?.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </Select>
          </div>
        );
      case "budget":
        return (
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 start-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden>
              $
            </span>
            <input
              {...common}
              type="text"
              inputMode="decimal"
              value={value}
              placeholder={field.placeholder}
              onChange={(e) => ctx.setValue(field.id, e.target.value)}
              className={cn(inputClass, "h-12 ps-7 tabular-nums")}
            />
          </div>
        );
      case "quantity":
        return (
          <input
            {...common}
            type="text"
            inputMode="numeric"
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => ctx.setValue(field.id, e.target.value)}
            className={cn(inputClass, "h-12 tabular-nums")}
          />
        );
      default:
        if (field.kind === "link")
          return (
            <div className="relative">
              <input
                {...common}
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                value={value}
                placeholder={linkExample(platform)}
                onChange={(e) => ctx.setValue(field.id, e.target.value)}
                className={cn(inputClass, "h-12 pe-24")}
              />
              <PasteButton
                onPaste={(text) => {
                  ctx.setValue(field.id, text);
                  ctx.touch(field.id);
                }}
              />
            </div>
          );
        return (
          <input
            {...common}
            type={field.kind === "date" ? "date" : "text"}
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => ctx.setValue(field.id, e.target.value)}
            className={cn(inputClass, "h-12")}
          />
        );
    }
  })();

  const limits = field.kind === "quantity" ? service.limits : null;
  // Common amounts as one-tap shortcuts, kept inside the service's own limits when it has them.
  const presets = field.kind === "quantity" ? QUANTITY_PRESETS.filter((n) => !limits || (n >= limits.min && n <= limits.max)) : [];
  const linkOk = field.kind === "link" && !error && !warning && Boolean(parseLink(value.trim()));
  const total = field.kind === "quantity" ? pricing(service, ctx.values)?.total : null;

  return (
    <div className={cn(wide && "sm:col-span-2")}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold">
          {field.label}
        </label>
        <span className="text-[0.7rem] font-medium text-muted-foreground">{limits ? `Min ${count(limits.min)} · Max ${count(limits.max)}` : field.required ? "Required" : "Optional"}</span>
      </div>
      <div className={cn(presets.length && "grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]")}>
      {control}
      {presets.length ? (
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Common quantities">
          {presets.map((n) => {
            const on = parseNumber(value) === n;
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  ctx.setValue(field.id, String(n));
                  ctx.touch(field.id);
                }}
                className={cn(
                  "inline-flex h-12 items-center justify-center gap-1 rounded-xl border bg-card px-2 text-sm font-semibold tabular-nums shadow-xs transition-[background-color,border-color,color] hover:border-primary/50 hover:bg-secondary/40 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                  on && "border-primary bg-primary text-primary-foreground shadow-[0_8px_20px_-12px_rgb(112_71_235/0.9)] hover:bg-primary",
                )}
              >
                {on ? <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden /> : null}
                {count(n)}
              </button>
            );
          })}
        </div>
      ) : null}
      </div>
      {linkOk ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-ok">
          <CircleCheck className="size-3.5 shrink-0" aria-hidden /> Link looks good. Make sure it&apos;s public.
        </p>
      ) : null}
      {field.help && !linkOk && field.kind !== "quantity" ? (
        <p id={`${id}-help`} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {field.help}
        </p>
      ) : null}
      <FieldMessage id={`${id}-msg`} error={error} warning={warning} />
      {field.kind === "quantity" && !error && total ? (
        <p className="mt-2.5 flex items-center justify-between gap-3 rounded-xl bg-secondary/60 px-3.5 py-2.5 text-sm dark:bg-secondary/30" aria-live="polite">
          <span className="text-muted-foreground">
            Total for <b className="font-semibold text-foreground">{count(parseNumber(value))}</b>
          </span>
          <b className="font-heading text-base tabular-nums">{total}</b>
        </p>
      ) : null}
    </div>
  );
}

/** An example link in the platform's own shape, e.g. https://instagram.com/… */
const linkExample = (platform: Platform) => {
  const host = LINK_HOSTS[platform.id]?.[0];
  return host ? `https://${host}/…` : "https://…";
};

/** Pastes the clipboard into the field in one tap (hidden where the browser doesn't allow reading it). */
function PasteButton({ onPaste }: { onPaste: (text: string) => void }) {
  const hydrated = useHydrated();
  if (!hydrated || !navigator.clipboard?.readText) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          const text = (await navigator.clipboard.readText()).trim();
          if (text) onPaste(text.slice(0, 500));
        } catch {
          // Permission refused: the customer can still paste by hand.
        }
      }}
      className="absolute top-1/2 end-1.5 inline-flex h-9 -translate-y-1/2 items-center gap-1.5 rounded-lg border bg-muted/60 px-2.5 text-xs font-semibold text-foreground/80 transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
    >
      <ClipboardPaste className="size-3.5" aria-hidden /> Paste
    </button>
  );
}

function FieldMessage({ id, error, warning }: { id: string; error: string | null; warning: string | null }) {
  if (!error && !warning) return null;
  return (
    <p id={id} role={error ? "alert" : undefined} className={cn("mt-1.5 flex items-start gap-1.5 text-xs font-medium", error ? "text-destructive" : "text-soon")}>
      {error ? <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> : <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />}
      {error ?? warning}
    </p>
  );
}

/** Delivery notes without the pricing line, which the checkout status already covers. */
const deliveryNotes = (s: Service) => CATEGORY_DELIVERY[s.category].filter((n) => !n.startsWith("Ordering opens"));

function NotesList({ service, password = true }: { service: Service; password?: boolean }) {
  const tag = "inline-flex items-center gap-1.5 rounded-lg bg-card px-2.5 py-1 text-xs leading-snug text-muted-foreground ring-1 ring-border/70";
  return (
    <ul className="flex flex-wrap gap-1.5">
      {deliveryNotes(service).map((n) => (
        <li key={n} className={tag}>
          <Info className="size-3 shrink-0 text-primary/70" aria-hidden />
          {n}
        </li>
      ))}
      {password ? (
        <li className={tag}>
          <Lock className="size-3 shrink-0 text-primary/70" aria-hidden />
          <span className="font-medium text-foreground">We never ask for your password</span>
        </li>
      ) : null}
    </ul>
  );
}

/** What to know about the service, in one light panel. */
function GoodToKnow({ service, className, titleId = "notes-title", password = true }: { service: Service; className?: string; titleId?: string; password?: boolean }) {
  return (
    <section aria-labelledby={titleId} className={cn("rounded-xl bg-muted/40 px-3.5 py-3", className)}>
      <h3 id={titleId} className="mb-2 flex items-center gap-1.5 text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase">
        <ShieldCheck className="size-3.5 text-primary" aria-hidden /> Good to know
      </h3>
      <NotesList service={service} password={password} />
    </section>
  );
}

/** One part of the review, with an Edit action that returns to its step. */
function ReviewSection({
  ctx,
  id,
  title,
  to,
  children,
  className,
}: {
  ctx: FlowContext;
  id: string;
  title: string;
  to: Step;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-t px-4 py-3.5 sm:px-6", className)} aria-labelledby={id}>
      <div className="flex items-center justify-between gap-3">
        <h3 id={id} className="text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase">
          {title}
        </h3>
        <button
          type="button"
          onClick={() => ctx.goTo(to)}
          aria-label={`Edit ${title.toLowerCase()}`}
          className={cn(dashButton.ghost, "-me-2 h-9 gap-1.5")}
        >
          <Pencil className="size-3.5" aria-hidden /> Edit
        </button>
      </div>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

function ReviewStep({ ctx, service }: StepProps & { service: Service }) {
  const platform = PLATFORM_BY_ID[service.platformId];
  const fields = CATEGORY_FIELDS[service.category];
  const price = pricing(service, ctx.values);
  // PAY-CRYPTO: in live mode an order can be paid with crypto once ordering and crypto payments are both open.
  const live = useLiveAccount();
  const cryptoReady = ctx.crypto.ready;

  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5">
      <Panel className="overflow-hidden">
        <div className="p-4 sm:p-6">
          <StepHeading ctx={ctx} title="Review your order" description="Check it once, then pay. Tap Edit to change anything." />
        </div>

        <ReviewSection ctx={ctx} id="review-service" title="Service" to={1}>
          <div className="flex items-center gap-3">
            <PlatformTile platform={platform} size="sm" className="size-9 rounded-lg" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{service.name}</p>
              <p className="truncate text-sm text-muted-foreground">
                {platform.name} · {CATEGORY_META[service.category].label}
              </p>
            </div>
          </div>
        </ReviewSection>

        <ReviewSection ctx={ctx} id="review-details" title="Details" to={2}>
          <dl className="divide-y">
            {fields.map((f) => {
              const v = displayValue(f, ctx.values[f.id]);
              if (!v && !f.required) return null;
              return (
                <div key={f.id} className="grid grid-cols-1 gap-0.5 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
                  <dt className="text-sm text-muted-foreground">{f.kind === "consent" ? "Confirmation" : f.label}</dt>
                  <dd className={cn("text-sm font-medium break-words whitespace-pre-line", f.kind === "link" && "font-mono text-[0.8rem]")}>{v}</dd>
                </div>
              );
            })}
          </dl>
        </ReviewSection>

        <section className="border-t bg-muted/30 px-4 py-4 sm:px-6" aria-labelledby="review-price">
          <h3 id="review-price" className="text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase">
            Price
          </h3>
          <PriceRows service={service} values={ctx.values} hideAmount className="mt-2.5" />
        </section>
        {live && ctx.balance.checkoutOpen && ctx.balance.totalCents !== null ? (
          <PayPanel ctx={ctx} service={service} />
        ) : live ? (
          <CryptoPayPanel service={service} values={ctx.values} crypto={ctx.crypto} />
        ) : null}
      </Panel>

      {/* One consolidated notice: checkout status first, then what to know about the service */}
      <Panel className="overflow-hidden" aria-labelledby="before-title">
        <div role="status" className={cn("flex gap-3 border-b border-soon/20 bg-soon-soft/50 p-4 sm:p-5", (cryptoReady || ctx.balance.checkoutOpen) && "hidden")}>
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-soon-soft text-soon" aria-hidden>
            <Lock className="size-4" />
          </span>
          <div className="text-sm leading-relaxed">
            <p className="font-semibold">{price ? "Checkout isn't open yet" : "Pricing pending — ordering isn't open for this service yet"}</p>
            <p className="mt-0.5 text-muted-foreground">
              {price ? "" : "Pricing, fulfilment and compliance are still being verified. "}
              No order will be created and your balance won&apos;t change.
            </p>
          </div>
        </div>
        <GoodToKnow service={service} titleId="before-title" password={false} className="rounded-none border-0" />
      </Panel>
    </div>
  );
}

/** The order total shown before the quote (the server re-prices it; this is only for display and limits). */
function orderCents(service: Service, values: Values) {
  if (!service.price || service.price.currency !== "USD" || service.price.unit !== "per 1,000" || !isQuantityBased(service.category)) return null;
  const qty = parseNumber(values.quantity ?? "");
  return Number.isSafeInteger(qty) && qty > 0 ? orderTotalCents("per1000", priceMicros(service.price), qty) : null;
}

/** The order exactly as the server expects it (it re-validates and re-prices everything). */
function orderRequestOf(service: Service, values: Values): OrderRequest {
  const details: Record<string, string | boolean> = {};
  for (const f of CATEGORY_FIELDS[service.category]) {
    if (f.kind === "quantity" || f.kind === "link" || f.kind === "budget") continue;
    const v = (values[f.id] ?? "").trim();
    if (f.kind === "consent") {
      if (v) details[f.id] = true;
    } else if (v) details[f.id] = v;
  }
  return { serviceId: service.id, quantity: parseNumber(values.quantity ?? "") || 0, link: (values.link ?? "").trim(), details };
}

/** Where a NOWPayments top-up for this order stands, after the customer comes back. */
function TopUpStatus({ ctx }: { ctx: FlowContext }) {
  const r = ctx.pay.resume;
  if (!r || !r.status) return r ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Clock3 className="size-4 animate-pulse" aria-hidden /> Checking your payment…</p> : null;
  const map: Record<string, { tone: "wait" | "ok" | "bad"; title: string; body: string }> = {
    created: { tone: "wait", title: "Waiting for your payment", body: "Finish paying on the NOWPayments page. This updates by itself." },
    awaiting_payment: { tone: "wait", title: "Waiting for your payment", body: "If you've paid, the network can take a few minutes to confirm it. This updates by itself." },
    settling: { tone: "wait", title: "Payment received, confirming", body: "The blockchain is confirming your payment. Usually a few minutes." },
    settled: { tone: "wait", title: "Payment confirmed", body: "Adding it to your balance…" },
    under_review: { tone: "wait", title: "Payment received, our team is checking it", body: r.reason ?? "You'll be able to place the order as soon as it's added." },
    credited: { tone: "ok", title: "Funds added to your balance", body: ctx.balance.placing ? "Placing your order…" : ctx.balance.enough ? "You can place your order now." : "Your balance updated." },
    expired: { tone: "bad", title: "The payment window closed", body: "No payment arrived in time. You can start a new payment below." },
    failed: { tone: "bad", title: "The payment didn't complete", body: r.reason ?? "Nothing was charged. You can try again below." },
    rejected: { tone: "bad", title: "The payment wasn't accepted", body: r.reason ?? "Contact support if you were charged." },
  };
  const m = map[r.status] ?? map.awaiting_payment!;
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-xl border p-3.5", m.tone === "ok" ? "border-ok/30 bg-ok-soft/50" : m.tone === "bad" ? "border-destructive/30 bg-destructive/5" : "border-primary/25 bg-secondary/40")}>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", m.tone === "ok" ? "bg-ok-soft text-ok" : m.tone === "bad" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")} aria-hidden>
        {m.tone === "ok" ? <CircleCheck className="size-5" /> : m.tone === "bad" ? <CircleAlert className="size-5" /> : <Clock3 className="size-5 animate-pulse motion-reduce:animate-none" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{m.title}</p>
        <p className="text-sm text-muted-foreground">{m.body}</p>
      </div>
      {r.status === "awaiting_payment" && r.payUrl ? (
        <a href={r.payUrl} className="inline-flex h-9 shrink-0 items-center rounded-full border bg-card px-3 text-xs font-semibold hover:bg-muted">
          Open checkout
        </a>
      ) : null}
    </div>
  );
}

/**
 * How to pay for this order, once checkout is open: from the balance when it covers the total; otherwise one clear
 * "Add $X & place order" through NOWPayments (the order is kept safe meanwhile), with manual crypto tucked away.
 */
function PayPanel({ ctx, service }: { ctx: FlowContext; service: Service }) {
  const b = ctx.balance;
  const pay = ctx.pay;
  const total = b.totalCents ?? 0;
  const waiting = Boolean(pay.resume && pay.resume.status && !["credited", "expired", "failed", "rejected", "cancelled"].includes(pay.resume.status));
  const leftover = pay.topUpCents - pay.shortCents;
  const btn = "inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-[0.95rem] font-semibold whitespace-nowrap text-primary-foreground shadow-[0_10px_28px_-14px_rgb(112_71_235/0.8)] hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto";

  return (
    <section className="space-y-3.5 border-t px-4 py-4 sm:px-6 sm:py-5" aria-labelledby="pay-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="pay-title" className="font-heading text-base font-bold">
          {b.enough ? "Pay from your balance" : "Pay for this order"}
        </h3>
        <p className="text-sm text-muted-foreground tabular-nums">
          Balance <b className="text-foreground">{formatCents(b.availableCents)}</b> · Order <b className="text-foreground">{formatCents(total)}</b>
        </p>
      </div>

      <TopUpStatus ctx={ctx} />

      {b.enough ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">After this order: {formatCents(b.availableCents - total)} left.</p>
          <button type="button" onClick={b.place} disabled={b.placing} className={btn}>
            <CircleCheck className="size-4" aria-hidden /> {b.placing ? "Placing order…" : `Place order · ${formatCents(total)}`}
          </button>
        </div>
      ) : waiting ? null : pay.nowpayOn && pay.topUpCents <= 500_000 ? (
        <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/[0.06] to-transparent p-4 dark:from-primary/15">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex -space-x-2" aria-hidden>
              {["USDT", "BTC", "ETH", "BNB"].map((a) => (
                <CryptoIcon key={a} symbol={a} className="size-8 rounded-full ring-2 ring-card" />
              ))}
            </span>
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-semibold">Add {formatCents(pay.topUpCents)} with crypto</span>
              <span className="block text-muted-foreground">
                Instant checkout: USDT, BTC, ETH, BNB and more.{leftover > 0 ? ` ${formatCents(leftover)} stays in your balance${pay.topUpCents === 1_000 ? " ($10 minimum top-up)" : ""}.` : ""}
              </span>
            </p>
          </div>
          <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={pay.autoPlace} onChange={(e) => pay.setAutoPlace(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
            <span>Place my order automatically when the payment is confirmed</span>
          </label>
          <button type="button" onClick={pay.start} disabled={pay.starting} className={cn(btn, "mt-3.5 sm:w-full")}>
            {pay.starting ? "Opening secure checkout…" : pay.autoPlace ? `Add ${formatCents(pay.topUpCents)} & place order` : `Add ${formatCents(pay.topUpCents)} to my balance`}
            {pay.starting ? null : <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />}
          </button>
          <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden /> Your order is kept while you pay. You&apos;ll come back here.
          </p>
          {pay.error ? (
            <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              {pay.error}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4">
          <p className="text-sm text-muted-foreground">Add {formatCents(Math.max(pay.shortCents, 1_000))} or more to your balance, then come back to place this order.</p>
          <Link href="/dashboard/add-funds" className={btn}>
            Add funds
          </Link>
        </div>
      )}

      {b.error ? (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {b.error}
        </p>
      ) : null}

      {!b.enough && ctx.crypto.ready ? (
        <details className="group rounded-xl border">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-semibold text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            Other ways to pay
            <ArrowRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <CryptoPayPanel service={service} values={ctx.values} crypto={ctx.crypto} />
        </details>
      ) : null}
    </section>
  );
}

function CryptoPayPanel({ service, values, crypto }: { service: Service; values: Values; crypto: FlowContext["crypto"] }) {
  const { state, ready } = crypto;
  const reason = state.loading ? "Checking crypto payments…" : state.error ?? (!state.data?.open ? state.data?.reason : !state.data.checkoutOpen ? "Ordering isn't open yet, so orders can't be paid for. Nothing has been charged." : null);
  return (
    <section className="border-t" aria-labelledby="crypto-pay-title">
      <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:px-6">
        <div className="flex -space-x-2" aria-hidden>
          {["USDT", "BTC", "ETH", "BNB"].map((a) => (
            <CryptoIcon key={a} symbol={a} className="size-9 rounded-full ring-2 ring-card" />
          ))}
        </div>
        <div className="min-w-0">
          <h3 id="crypto-pay-title" className="font-semibold">
            Send crypto to our wallet
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{ready ? "Pay this order directly from your wallet (USDT, BTC, ETH or BNB), then submit the transaction ID. Our team confirms it." : reason}</p>
        </div>
        <button
          type="button"
          onClick={() => crypto.setOpen(true)}
          disabled={!ready}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold whitespace-nowrap text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground sm:w-auto"
        >
          <Lock className="size-4" aria-hidden /> Pay manually
        </button>
      </div>
      {ready ? <CryptoCheckoutDialog open={crypto.open} onOpenChange={crypto.setOpen} order={orderRequestOf(service, values)} orderLabel={service.name} amountCents={orderCents(service, values) ?? undefined} /> : null}
    </section>
  );
}

function PriceRows({ service, values, className, hideAmount }: { service: Service | null; values: Values; className?: string; hideAmount?: boolean }) {
  const live = useLiveAccount();
  const price = pricing(service, values);
  const qtyBased = service ? isQuantityBased(service.category) : true;
  const amountLabel = qtyBased ? "Quantity" : "Campaign budget";
  const amountValue = qtyBased
    ? displayValue({ id: "quantity", label: "", kind: "quantity", required: true }, values.quantity)
    : displayValue({ id: "budget", label: "", kind: "budget", required: true }, values.budget);

  return (
    <dl className={cn("space-y-2 text-sm", className)}>
      {hideAmount ? null : (
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">{amountLabel}</dt>
          <dd className="font-medium tabular-nums">{amountValue ?? "—"}</dd>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Unit price</dt>
        <dd>{service ? price ? <span className="font-medium">{price.unit}</span> : <PricingPending /> : "—"}</dd>
      </div>
      <div className="flex items-center justify-between gap-3 border-t pt-2.5">
        <dt className="font-semibold">Total</dt>
        <dd className="font-heading text-base font-extrabold tabular-nums">{service ? price?.total ?? <PricingPending /> : "—"}</dd>
      </div>
      <div className="flex items-center justify-between gap-3">
        <dt className="flex items-center gap-1.5 text-muted-foreground">
          Available balance {live ? null : <DemoTag className="h-4 px-1.5 text-[0.55rem] text-muted-foreground">Demo</DemoTag>}
        </dt>
        <dd className="font-medium tabular-nums">
          <WalletBalance />
        </dd>
      </div>
    </dl>
  );
}

/* -------------------------------------------------------------------------- */
/*  Summary & actions                                                         */
/* -------------------------------------------------------------------------- */

const ACTION_LABEL = ["Continue", "Add details", "Review order", "Place order"] as const;
const COMPACT_LABEL = ["Continue", "Continue", "Review", "Place order"] as const;

function actionState(ctx: FlowContext) {
  switch (ctx.step) {
    case 0:
      return { disabled: !ctx.platform, hint: ctx.platform ? null : "Select a platform to continue." };
    case 1:
      return { disabled: !ctx.service, hint: ctx.service ? null : "Select a service to continue." };
    case 2:
      return { disabled: false, hint: null };
    default:
      if (ctx.balance.checkoutOpen && ctx.service?.price && ctx.balance.enough) return { disabled: false, hint: "Paid from your balance" };
      if (ctx.pay.resume && ctx.pay.resume.status && !["credited", "expired", "failed", "rejected", "cancelled"].includes(ctx.pay.resume.status)) return { disabled: true, hint: "Waiting for your payment to be confirmed…" };
      if (ctx.balance.checkoutOpen && ctx.service?.price && ctx.pay.nowpayOn && ctx.pay.topUpCents && ctx.pay.topUpCents <= 500_000) return { disabled: false, hint: `Pay with crypto · ${formatCents(ctx.pay.topUpCents - ctx.pay.shortCents)} stays in your balance` };
      if (ctx.crypto.ready && ctx.service?.price) return { disabled: false, hint: "Pay with USDT, BTC, ETH or BNB" };
      if (ctx.balance.checkoutOpen && ctx.service?.price) return { disabled: true, hint: "Add funds to your balance to place this order." };
      return {
        disabled: true,
        hint: ctx.service?.price ? "Checkout isn't open yet — nothing is charged." : "Pricing pending — ordering opens once this service is verified.",
      };
  }
}

function PrimaryAction({ ctx, compact, className }: { ctx: FlowContext; compact?: boolean; className?: string }) {
  const { disabled } = actionState(ctx);
  const review = ctx.step === 3;
  const payBalance = review && ctx.balance.checkoutOpen && Boolean(ctx.service?.price) && ctx.balance.enough;
  const { disabled: off } = actionState(ctx);
  const topUp = review && !payBalance && !off && ctx.balance.checkoutOpen && ctx.pay.nowpayOn && ctx.pay.topUpCents > 0;
  const payCrypto = review && !payBalance && !topUp && ctx.crypto.ready;
  return (
    <button
      type="button"
      onClick={payBalance ? ctx.balance.place : topUp ? ctx.pay.start : payCrypto ? () => ctx.crypto.setOpen(true) : ctx.next}
      disabled={disabled || (payBalance && ctx.balance.placing) || (topUp && ctx.pay.starting)}
      aria-disabled={disabled}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[0.95rem] font-semibold whitespace-nowrap text-primary-foreground shadow-[0_10px_28px_-14px_rgb(112_71_235/0.8)] transition-[background-color,translate] hover:-translate-y-px hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none active:translate-y-0 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:hover:translate-y-0 motion-reduce:hover:translate-y-0",
        className,
      )}
    >
      {review ? <Lock className="size-4" aria-hidden /> : null}
      {payBalance ? (ctx.balance.placing ? "Placing…" : "Place order") : topUp ? (ctx.pay.starting ? "Opening…" : `Add ${formatCents(ctx.pay.topUpCents)} & pay`) : payCrypto ? "Pay with crypto" : (compact ? COMPACT_LABEL : ACTION_LABEL)[ctx.step]}
      {review ? null : <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />}
    </button>
  );
}

function SelectionLine({ ctx }: { ctx: FlowContext }) {
  if (!ctx.platform) {
    return (
      <div className="flex items-center gap-3">
        <span className="size-9 shrink-0 rounded-xl border-2 border-dashed" aria-hidden />
        <p className="text-sm text-muted-foreground">Pick a platform and service to begin.</p>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <PlatformTile platform={ctx.platform} size="sm" className="size-9 rounded-xl" />
      <div className="min-w-0">
        <p className={cn("truncate text-sm font-semibold", !ctx.service && "text-muted-foreground")}>{ctx.service?.name ?? "Choose a service"}</p>
        <p className="truncate text-xs text-muted-foreground">{ctx.platform.name}</p>
      </div>
    </div>
  );
}

/** Sticky order summary on wide screens: the selection, live price lines and the step actions. */
function SummaryCard({ ctx }: { ctx: FlowContext }) {
  const { hint } = actionState(ctx);
  const live = useLiveAccount();
  return (
    <Panel className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 className="font-heading text-[0.98rem] font-bold tracking-tight">Order summary</h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          Step {visibleOf(ctx.step) + 1} of {VISIBLE_STEPS.length}
        </span>
      </div>

      <div className="p-5">
        <SelectionLine ctx={ctx} />
        <PriceRows service={ctx.service} values={ctx.values} className="mt-4 border-t pt-4" />

        <div className="mt-5 flex gap-2">
          {ctx.step > 0 ? (
            <button type="button" onClick={ctx.back} className={cn(dashButton.secondary, "h-12 shrink-0 px-4")}>
              Back
            </button>
          ) : null}
          <PrimaryAction ctx={ctx} className="flex-1 px-4" />
        </div>
        {hint ? <p className="mt-2.5 text-center text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
        <OrderPromise className="mt-4 grid-cols-1 gap-y-2 border-t pt-4" />
      </div>

      <div className="border-t bg-muted/30 px-5 py-3">
        <p className="flex items-center justify-center gap-1.5 text-[0.7rem] text-muted-foreground">
          <Lock className="size-3" aria-hidden /> {live ? "Secure checkout. Nothing is charged until you pay." : "No payment is taken in this preview."}
        </p>
        <FxNote className="mt-1.5 justify-center" />
      </div>
    </Panel>
  );
}

const FIELD_SELECTOR = "input:not([type=checkbox]):not([type=radio]), textarea, select";

/** True while a text field has focus on a touch device, when the on-screen keyboard is likely open. */
function useEditingOnTouch() {
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)");
    const check = () =>
      // Wait a frame so moving between fields doesn't flicker the bar.
      requestAnimationFrame(() => {
        const el = document.activeElement;
        setEditing(coarse.matches && el instanceof HTMLElement && el.matches(FIELD_SELECTOR));
      });
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, []);
  return editing;
}

function MobileActionBar({ ctx }: { ctx: FlowContext }) {
  const { hint } = actionState(ctx);
  const editing = useEditingOnTouch();
  const total = pricing(ctx.service, ctx.values)?.total;
  const line = ctx.service ? ctx.service.name : ctx.platform ? ctx.platform.name : "Nothing selected yet";
  const sub = hint ?? (total ? `Total ${total}` : ctx.service && !ctx.service.price ? "Pricing pending" : `Step ${visibleOf(ctx.step) + 1} of ${VISIBLE_STEPS.length}`);
  return (
    <>
      {/* Keeps the last card clear of the fixed bar */}
      <div className="h-24 xl:hidden" aria-hidden />
      <div
        inert={editing}
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgb(32_33_39/0.25)] backdrop-blur-xl transition-transform duration-200 motion-reduce:transition-none lg:left-(--sidebar) xl:hidden rtl:lg:left-0! rtl:lg:right-(--sidebar)!",
          editing && "translate-y-full",
        )}
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2.5 px-3 py-2.5 sm:gap-3 sm:px-4">
          {ctx.step > 0 ? (
            <button
              type="button"
              onClick={ctx.back}
              aria-label="Back"
              className="grid size-11 shrink-0 place-items-center rounded-full border bg-card transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
            >
              <ArrowLeft className="size-5 rtl:-scale-x-100" aria-hidden />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{line}</p>
            <p className="truncate text-xs text-muted-foreground">{sub}</p>
          </div>
          <PrimaryAction ctx={ctx} compact className="h-11 px-5" />
        </div>
      </div>
    </>
  );
}
