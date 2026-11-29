import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { services } from "./catalog";
import { createdAt, oneOf, ts } from "./helpers";
import { users } from "./identity";

/*
 * LAUNCH-01: launch controls. The six service approvals and each service's activation live on
 * `service_eligibility`; these tables add the evidence trail and the two-person requests for the platform-wide
 * switches. Both are protected by triggers in 0029 (events are append-only; a decided request is final).
 */

export const LAUNCH_GATES = ["policy", "supplier", "fulfillment", "payment", "legal", "technical"] as const;
export const LAUNCH_SIGNOFFS = ["legal_tax", "financial_controls"] as const;
export const LAUNCH_EVENT_ACTIONS = [
  "approved",
  "revoked",
  "activated",
  "suspended",
  "signoff_recorded",
  "signoff_revoked",
  "checkout_opened",
  "checkout_closed",
  "crypto_suspended",
  "crypto_resumed",
  "request_created",
  "request_declined",
  "request_cancelled",
] as const;
export const LAUNCH_REQUEST_ACTIONS = ["open_checkout", "resume_crypto"] as const;
export const LAUNCH_REQUEST_STATUS = ["pending", "approved", "declined", "cancelled"] as const;

/**
 * Append-only history of every launch decision: who, when, and the evidence or reason they gave. `item` is the
 * approval gate, the sign-off key or the request action, depending on `action`.
 */
export const launchEvents = pgTable(
  "launch_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serviceId: text("service_id").references(() => services.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    item: text("item"),
    /** Evidence for an approval or sign-off; the reason for a revocation, suspension or closure. */
    note: text("note").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
    requestId: uuid("request_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("launch_events_service_idx").on(t.serviceId, t.createdAt.desc()),
    index("launch_events_created_idx").on(t.createdAt.desc()),
    check("launch_events_action_check", oneOf(t.action, LAUNCH_EVENT_ACTIONS)),
    check("launch_events_note_check", sql`length(${t.note}) between 1 and 2000`),
    check("launch_events_gate_check", sql`${t.action} not in ('approved', 'revoked') or (${t.serviceId} is not null and ${oneOf(t.item, LAUNCH_GATES)})`),
    check("launch_events_signoff_check", sql`${t.action} not in ('signoff_recorded', 'signoff_revoked') or ${oneOf(t.item, LAUNCH_SIGNOFFS)}`),
  ],
);

/**
 * Opening checkout and resuming crypto payments need two people: the owner asks, a different staff member with
 * MFA approves, and only then does the change happen (after every blocker is checked again).
 */
export const launchRequests = pgTable(
  "launch_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    action: text("action").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    requestedAt: createdAt(),
    expiresAt: ts("expires_at").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "restrict" }),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
  },
  (t) => [
    uniqueIndex("launch_requests_one_pending").on(t.action).where(sql`${t.status} = 'pending'`),
    check("launch_requests_action_check", oneOf(t.action, LAUNCH_REQUEST_ACTIONS)),
    check("launch_requests_status_check", oneOf(t.status, LAUNCH_REQUEST_STATUS)),
    check("launch_requests_reason_check", sql`length(${t.reason}) between 10 and 2000`),
    check("launch_requests_decided_check", sql`(${t.status} = 'pending') = (${t.decidedAt} is null) and (${t.status} = 'pending') = (${t.decidedBy} is null)`),
    // Approving or declining is someone else's job; only cancelling is done by the requester.
    check("launch_requests_four_eyes_check", sql`${t.status} not in ('approved', 'declined') or ${t.decidedBy} <> ${t.requestedBy}`),
    check("launch_requests_cancel_check", sql`${t.status} <> 'cancelled' or ${t.decidedBy} = ${t.requestedBy}`),
  ],
);
