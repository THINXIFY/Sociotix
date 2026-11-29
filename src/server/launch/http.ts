import "server-only";
import { requireStaffSession } from "../auth";
import { allows } from "../auth/permissions";
import { requireRecentReauth } from "../auth/staff";
import { errors } from "../errors";
import type { LaunchActor } from "./controls";

/**
 * Launch controls: staff with MFA (every staff session) and Services: View can see the page. Each action checks its
 * own permission (owner-only where stated) in src/server/launch/controls.ts; every change needs a fresh
 * re-authentication.
 */
export async function launchViewer(opts: { change?: boolean } = {}): Promise<LaunchActor> {
  const ctx = await requireStaffSession();
  if (!allows(ctx.access, "services:view")) throw errors.forbidden("open Launch controls");
  if (opts.change) requireRecentReauth(ctx.session);
  return { userId: ctx.session.userId, roleKey: ctx.staff.roleKey, access: ctx.access };
}
