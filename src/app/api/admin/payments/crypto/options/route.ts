import { requireStaff } from "@/server/auth";
import { allows } from "@/server/auth/permissions";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { isActiveOwner, optionsForStaff } from "@/server/payments/crypto/options";

/** The five receiving wallets with their confirmation and ownership state, and what this viewer may do. */
export const GET = route(async () => {
  const actor = await requireStaff("payments:view");
  const access = actor.context.access!;
  return privateJson({
    ...(await optionsForStaff(getDb(), actor.userId)),
    can: { manage: allows(access, "payments:manage"), approveDeposits: allows(access, "approveDeposits"), securitySettings: allows(access, "securitySettings"), owner: await isActiveOwner(getDb(), actor.userId) },
  });
});
