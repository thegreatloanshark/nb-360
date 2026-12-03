import { query } from "./_generated/server";
import { canApprovePayouts, canApproveTemplates, canEditTemplates, canSeeAll, currentPerson, requireThat } from "./lib/access";

/** Who is signed in and what they may do. null = signed in but no NB 360 access. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { signedIn: false as const };
    const p = await currentPerson(ctx);
    if (!p) return { signedIn: true as const, access: false as const, email: identity.email ?? "" };
    return {
      signedIn: true as const,
      access: true as const,
      person: { _id: p._id, name: p.name, email: p.email, role: p.role, vertical: p.vertical },
      can: {
        seeAll: canSeeAll(p),
        editTemplates: canEditTemplates(p),
        approveTemplates: canApproveTemplates(p),
        approvePayouts: canApprovePayouts(p),
      },
    };
  },
});

/** VH list for the oversight filter on My milestones. */
export const vhs = query({
  args: {},
  handler: async (ctx) => {
    await requireThat(ctx, canSeeAll, "the internal team");
    const rows = await ctx.db.query("people").withIndex("by_role", (q) => q.eq("role", "vh")).collect();
    return rows.filter((p) => p.active).map((p) => ({ _id: p._id, name: p.name, vertical: p.vertical }));
  },
});
