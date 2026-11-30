/*
 * LAUNCH-01: what the Launch controls page shows, shared by the server and the admin UI. No secrets, no database.
 */

export const GATE_IDS = ["policy", "supplier", "fulfillment", "payment", "legal", "technical"] as const;
export type GateId = (typeof GATE_IDS)[number];

/** Who may record (or revoke) each approval. `owner` means the Owner role only. */
export type GateAuthority = "services:manage" | "providers:manage" | "payments:manage" | "owner";

export const GATES: Record<GateId, { label: string; short: string; question: string; evidenceHint: string; authority: GateAuthority; authorityLabel: string }> = {
  policy: {
    label: "Platform policy review",
    short: "Policy",
    question: "Does this service comply with the platform's terms and our acceptable-use policy?",
    evidenceHint: "Which policies you checked, and the outcome (for example: \"Reviewed Instagram Terms §4 and our AUP on 29 Nov; no fake engagement claims.\").",
    authority: "services:manage",
    authorityLabel: "Services: Manage",
  },
  supplier: {
    label: "Supplier verified",
    short: "Supplier",
    question: "Is the supplier (or our own team) able to deliver this, reliably, at the recorded cost?",
    evidenceHint: "Supplier name and reference, the test order or contract you checked, and the date.",
    authority: "providers:manage",
    authorityLabel: "Providers: Manage",
  },
  fulfillment: {
    label: "Fulfilment tested",
    short: "Fulfilment",
    question: "Has a real test order been delivered as described, within the stated time?",
    evidenceHint: "The test order reference, what was delivered and how long it took.",
    authority: "services:manage",
    authorityLabel: "Services: Manage",
  },
  payment: {
    label: "Payment accepted",
    short: "Payment",
    question: "Can customers pay for this service with an approved payment method (crypto), at a price that covers cost and fees?",
    evidenceHint: "The payment method, the price and margin you checked, and any limits.",
    authority: "payments:manage",
    authorityLabel: "Payments: Manage",
  },
  legal: {
    label: "Legal review",
    short: "Legal",
    question: "Is selling this service lawful where we operate, and do our Terms and Refund policy cover it?",
    evidenceHint: "Who reviewed it (you or your adviser), what they concluded, and the date.",
    authority: "owner",
    authorityLabel: "Owner",
  },
  technical: {
    label: "Technical readiness",
    short: "Technical",
    question: "Do ordering, the order form fields, limits and status updates work end-to-end for this service?",
    evidenceHint: "What you tested (order form, limits, status updates) and the result.",
    authority: "services:manage",
    authorityLabel: "Services: Manage",
  },
};

export const SIGNOFF_IDS = ["legal_tax", "financial_controls"] as const;
export type SignoffId = (typeof SIGNOFF_IDS)[number];
export const SIGNOFFS: Record<SignoffId, { label: string; question: string; evidenceHint: string }> = {
  legal_tax: {
    label: "Legal and tax review",
    question: "Accepting crypto is permitted for the business; tax treatment, sanctions screening and the Terms, Refund and Privacy pages are agreed.",
    evidenceHint: "Who advised, what they confirmed, and where the updated policies are published.",
  },
  financial_controls: {
    label: "Financial controls",
    question: "Wallet limits, confirmation counts, the daily review rota, the held-funds policy and daily reconciliation are agreed.",
    evidenceHint: "The agreed limits and confirmations, who reviews the queue and when, and the held-funds turnaround.",
  },
};

export type LaunchServiceStatus = "active" | "ready" | "in_review" | "not_started" | "unavailable";
export const SERVICE_STATUS_META: Record<LaunchServiceStatus, { label: string; explain: string }> = {
  active: { label: "Active", explain: "Activated: customers can order it whenever checkout is open." },
  ready: { label: "Ready to activate", explain: "All six approvals are recorded. The owner can activate it once the commerce lock is lifted." },
  in_review: { label: "In review", explain: "Some approvals are recorded." },
  not_started: { label: "Not started", explain: "No approvals recorded yet." },
  unavailable: { label: "Not listable", explain: "Hidden, draft, archived or unpriced, so it can't be activated." },
};

export type LaunchRequestAction = "open_checkout" | "resume_crypto";
export const REQUEST_META: Record<LaunchRequestAction, { label: string; approverLabel: string }> = {
  open_checkout: { label: "Open ordering and checkout", approverLabel: "a second staff member with Settings: Manage" },
  resume_crypto: { label: "Resume crypto payments", approverLabel: "a second staff member with Approve deposits" },
};

export interface GateView {
  id: GateId;
  approved: boolean;
  at: string | null;
  by: string | null;
  byMe: boolean;
  evidence: string | null;
  canRecord: boolean;
}

export interface LaunchServiceRow {
  id: string;
  name: string;
  platformId: string;
  platformName: string;
  category: string;
  priceUsd: number | null;
  unit: string | null;
  status: LaunchServiceStatus;
  approvals: number;
  gates: Record<GateId, boolean>;
  activatedAt: string | null;
}

export interface LaunchEventView {
  id: string;
  action: string;
  item: string | null;
  note: string;
  by: string;
  at: string;
  serviceId: string | null;
  serviceName: string | null;
}

export interface LaunchServiceDetail extends LaunchServiceRow {
  visible: boolean;
  draft: boolean;
  archived: boolean;
  gateViews: GateView[];
  activatedBy: string | null;
  reviewers: number;
  activationBlockers: string[];
  canActivate: boolean;
  canSuspend: boolean;
  history: LaunchEventView[];
}

export interface LaunchRequestView {
  id: string;
  action: LaunchRequestAction;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  mine: boolean;
  canDecide: boolean;
  decideBlockers: string[];
}

export interface LaunchOverview {
  viewer: { isOwner: boolean; canManageServices: boolean; canManagePayments: boolean; canApproveDeposits: boolean; canManageSettings: boolean };
  commerceLock: boolean;
  checkout: { open: boolean; openBlockers: string[] };
  crypto: {
    envOn: boolean;
    suspended: boolean;
    live: boolean;
    resumeBlockers: string[];
    wallets: {
      id: string;
      asset: string;
      networkLabel: string;
      badge: string;
      chain: string;
      address: string;
      enabled: boolean;
      confirmed: { at: string; by: string } | null;
      ownership: { at: string; by: string } | null;
      minCents: number;
      maxCents: number;
      confirmations: number;
    }[];
    held: { count: number; usdCents: number };
  };
  methods: { id: string; label: string; state: "planned" | "disabled"; note: string }[];
  services: { total: number; active: number; ready: number; inReview: number; notStarted: number; unavailable: number };
  signoffs: { id: SignoffId; recorded: boolean; at: string | null; by: string | null; evidence: string | null }[];
  staff: { mfaReady: number; needed: number };
  /** LAUNCH-OWNER-01: services the owner can activate in one step, and what would still stop ordering opening. */
  ownerLaunch: { launchable: number; blockers: string[] };
  reconciliation: { ok: boolean; checkedAt: string; exceptions: { code: string; message: string; reference?: string }[]; error: string | null };
  requests: LaunchRequestView[];
  platforms: { id: string; name: string }[];
  recent: LaunchEventView[];
}
