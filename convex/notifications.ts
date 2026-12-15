import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requirePerson } from "./lib/access";

/** The signed-in person's notifications, newest first (last in, first out). */
export const mine = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const me = await requirePerson(ctx, "nb360");
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_person_unread", (q) => q.eq("personId", me._id))
      .collect();
    const sorted = rows.sort((a, b) => b._creationTime - a._creationTime);
    return {
      unread: sorted.filter((n) => n.readAt === undefined).length,
      items: sorted.slice(0, Math.min(limit ?? 20, 50)).map((n) => ({
        _id: n._id,
        at: n._creationTime,
        kind: n.kind ?? null,
        title: n.title,
        link: n.link,
        read: n.readAt !== undefined,
      })),
    };
  },
});

export const markRead = mutation({
  args: { id: v.optional(v.id("notifications")) },
  handler: async (ctx, { id }) => {
    const me = await requirePerson(ctx, "nb360");
    const now = Date.now();
    if (id) {
      const n = await ctx.db.get(id);
      if (n && n.personId === me._id && n.readAt === undefined) await ctx.db.patch(id, { readAt: now });
      return;
    }
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_person_unread", (q) => q.eq("personId", me._id).eq("readAt", undefined))
      .collect();
    for (const n of unread) await ctx.db.patch(n._id, { readAt: now });
  },
});
