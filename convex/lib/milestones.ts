import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** When a milestone's email is sent, stamp emailedAt on the milestone. */
export async function markMilestoneEmailed(ctx: MutationCtx, sendId: Id<"emailSends">, at: number) {
  const send = await ctx.db.get(sendId);
  if (!send?.eventId) return;
  const event = await ctx.db.get(send.eventId);
  if (event?.subjectType !== "referralMilestone") return;
  const id = ctx.db.normalizeId("referralMilestones", event.subjectId);
  if (id) await ctx.db.patch(id, { emailedAt: at });
}
