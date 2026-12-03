import { v } from "convex/values";
import { query } from "./_generated/server";
import { sourceApp } from "./schema";
import { appId, canSeeAll, requirePerson, requireThat } from "./lib/access";

/**
 * The feed, newest first, optional source filter.
 * NB 360: the internal team sees everything.
 * VH360: everything except other VHs' referral events (open question: should a VH
 * see only their own vertical?). The internal team can pass vhId to see a VH's feed.
 */
export const feed = query({
  args: { app: appId, source: v.optional(sourceApp), vhId: v.optional(v.id("people")), limit: v.optional(v.number()) },
  handler: async (ctx, { app, source, vhId, limit }) => {
    const me = app === "nb360" ? await requireThat(ctx, "nb360", canSeeAll, "the internal team") : await requirePerson(ctx, "vh360");
    const n = Math.min(limit ?? 100, 300);
    const rows = source
      ? await ctx.db.query("events").withIndex("by_source_time", (q) => q.eq("sourceApp", source)).order("desc").take(n * 2)
      : await ctx.db.query("events").order("desc").take(n * 2);
    // Whose referral events to keep: everyone's (NB 360), a chosen VH's, or the VH's own.
    const viewer = app === "nb360" ? null : canSeeAll(me) ? (vhId ?? null) : me._id;
    const showAll = app === "nb360" || (canSeeAll(me) && !vhId);
    return rows
      .filter((e) => showAll || e.subjectType !== "referralMilestone" || e.payload?.vhId === viewer)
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
