import { query } from "./_generated/server";
import {
  appId,
  canApprovePayouts,
  canApproveTemplates,
  canEditTemplates,
  canSeeAll,
  currentPerson,
  hasApp,
  requireThat,
} from "./lib/access";
import { teamsOfRole } from "./lib/ticketRules";

/** Who is signed in, whether they may open this app, and what they may do in it. */
export const me = query({
  args: { app: appId },
  handler: async (ctx, { app }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { signedIn: false as const };
    const p = await currentPerson(ctx, app);
    if (!p) return { signedIn: true as const, access: false as const, email: identity.email ?? "" };
    return {
      signedIn: true as const,
      access: true as const,
      person: { _id: p._id, name: p.name, email: p.email, role: p.role, vertical: p.vertical },
      otherApp: hasApp(p, app === "nb360" ? "vh360" : "nb360"),
      ticketTeams: teamsOfRole(p.role),
      can: {
        seeAll: canSeeAll(p),
        editTemplates: canEditTemplates(p),
        approveTemplates: canApproveTemplates(p),
        approvePayouts: canApprovePayouts(p),
      },
    };
  },
});

/** VH list for the internal team's VH picker, in either app. */
export const vhs = query({
  args: { app: appId },
  handler: async (ctx, { app }) => {
    await requireThat(ctx, app, canSeeAll, "the internal team");
    const rows = await ctx.db.query("people").withIndex("by_role", (q) => q.eq("role", "vh")).collect();
    return rows.filter((p) => p.active).map((p) => ({ _id: p._id, name: p.name, vertical: p.vertical }));
  },
});
