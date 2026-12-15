import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { TicketTeam } from "./ticketRules";

/**
 * Active NB 360 people on a ticket team. Collections tickets go to Collections; if nobody is set up
 * as Collections yet, Banking Alliance (its parent function) gets them instead.
 */
export async function teamMembers(ctx: QueryCtx, team: TicketTeam): Promise<Id<"people">[]> {
  const of = async (role: TicketTeam) =>
    (await ctx.db.query("people").withIndex("by_role", (q) => q.eq("role", role)).collect())
      .filter((p) => p.active && p.apps.includes("nb360"))
      .map((p) => p._id);
  const ids = await of(team);
  return ids.length || team !== "collections" ? ids : of("banking_alliance");
}

/** Top notifications (Wall Kit style): one row per person, shown newest first. */
export async function notify(
  ctx: MutationCtx,
  personIds: Id<"people">[],
  n: { kind: string; title: string; link: string },
) {
  for (const personId of new Set(personIds)) {
    await ctx.db.insert("notifications", { personId, ...n });
  }
}
