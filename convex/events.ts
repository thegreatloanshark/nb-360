import { v } from "convex/values";
import { query } from "./_generated/server";
import { sourceApp } from "./schema";
import { canSeeAll, requirePerson } from "./lib/access";

/**
 * The feed: newest first, optional source filter.
 * Open question: should VHs see every event? Until answered, VHs see every event
 * except other VHs' referral milestones; the internal team sees everything.
 */
export const feed = query({
  args: { source: v.optional(sourceApp), limit: v.optional(v.number()) },
  handler: async (ctx, { source, limit }) => {
    const me = await requirePerson(ctx);
    const n = Math.min(limit ?? 100, 300);
    const rows = source
      ? await ctx.db.query("events").withIndex("by_source_time", (q) => q.eq("sourceApp", source)).order("desc").take(n * 2)
      : await ctx.db.query("events").order("desc").take(n * 2);
    const all = canSeeAll(me);
    return rows
      .filter((e) => all || e.subjectType !== "referralMilestone" || e.payload?.vhId === me._id)
      .slice(0, n)
      .map((e) => ({
        _id: e._id,
        _creationTime: e._creationTime,
        sourceApp: e.sourceApp,
        type: e.type,
        priority: e.priority,
        team: e.team,
        summary: e.summary,
      }));
  },
});
