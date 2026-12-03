import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  canApproveTemplates,
  canEditTemplates,
  canSeeAll,
  requireThat,
} from "./lib/access";
import { placeholders, render } from "./lib/outbox";
import { markMilestoneEmailed } from "./lib/milestones";

const audience = v.union(v.literal("vh"), v.literal("internal"), v.literal("leadership"));

// ---------- Templates ----------

export const listTemplates = query({
  args: {},
  handler: async (ctx) => {
    await requireThat(ctx, "either", (p) => canEditTemplates(p) || canApproveTemplates(p) || canSeeAll(p), "Branding and leadership");
    const rows = await ctx.db.query("emailTemplates").collect();
    return Promise.all(
      rows
        .sort((a, b) => a.key.localeCompare(b.key))
        .map(async (t) => {
          const approval = t.approvalId ? await ctx.db.get(t.approvalId) : null;
          const waiting = (
            await ctx.db
              .query("emailSends")
              .withIndex("by_template_status", (q) => q.eq("templateId", t._id).eq("status", "queued"))
              .collect()
          ).length;
          return { ...t, approval, waiting, fields: placeholders(t.subject, t.bodyHtml) };
        }),
    );
  },
});

export const saveTemplate = mutation({
  args: {
    id: v.optional(v.id("emailTemplates")),
    key: v.string(),
    name: v.string(),
    subject: v.string(),
    bodyHtml: v.string(),
    audience,
  },
  handler: async (ctx, a) => {
    await requireThat(ctx, "either", canEditTemplates, "Branding");
    const key = a.key.trim();
    if (!/^[a-z0-9_]+$/.test(key)) throw new ConvexError("Key must be lower-case letters, digits and _ only.");
    const clash = await ctx.db.query("emailTemplates").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (clash && clash._id !== a.id) throw new ConvexError(`A template with key ${key} already exists.`);
    const fields = { key, name: a.name.trim(), subject: a.subject, bodyHtml: a.bodyHtml, audience: a.audience };
    if (a.id) {
      // Any edit sends the template back to draft: the new wording needs approving.
      await ctx.db.patch(a.id, { ...fields, status: "draft", approvalId: undefined });
      return a.id;
    }
    return ctx.db.insert("emailTemplates", { ...fields, status: "draft" });
  },
});

export const requestApproval = mutation({
  args: { id: v.id("emailTemplates") },
  handler: async (ctx, { id }) => {
    const me = await requireThat(ctx, "either", canEditTemplates, "Branding");
    const t = await ctx.db.get(id);
    if (!t) throw new ConvexError("Template not found.");
    if (t.status !== "draft") throw new ConvexError("Only drafts can be sent for approval.");
    const current = t.approvalId && (await ctx.db.get(t.approvalId));
    if (current && current.status === "pending") return;
    const approvalId = await ctx.db.insert("approvals", {
      subjectType: "emailTemplate",
      subjectId: id,
      gate: "leadership",
      status: "pending",
      requestedBy: me._id,
    });
    await ctx.db.patch(id, { approvalId });
  },
});

export const decideTemplate = mutation({
  args: {
    id: v.id("emailTemplates"),
    decision: v.union(v.literal("approved"), v.literal("rejected"), v.literal("changes")),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { id, decision, note }) => {
    const me = await requireThat(ctx, "either", canApproveTemplates, "leadership approvers");
    const t = await ctx.db.get(id);
    const a = t?.approvalId && (await ctx.db.get(t.approvalId));
    if (!t || !a || a.status !== "pending") throw new ConvexError("Nothing is waiting for approval on this template.");
    await ctx.db.patch(a._id, { status: decision, decidedBy: me._id, decidedAt: Date.now(), note });
    if (decision !== "approved") return;
    await ctx.db.patch(id, { status: "approved" });
    // Release every email that was waiting for this template.
    const waiting = await ctx.db
      .query("emailSends")
      .withIndex("by_template_status", (q) => q.eq("templateId", id).eq("status", "queued"))
      .collect();
    for (const s of waiting) {
      await ctx.db.patch(s._id, { error: undefined });
      await ctx.scheduler.runAfter(0, internal.gmail.send, { sendId: s._id });
    }
  },
});

export const retireTemplate = mutation({
  args: { id: v.id("emailTemplates") },
  handler: async (ctx, { id }) => {
    await requireThat(ctx, "either", canEditTemplates, "Branding");
    await ctx.db.patch(id, { status: "retired" });
  },
});

export const preview = query({
  args: { subject: v.string(), bodyHtml: v.string() },
  handler: async (_ctx, { subject, bodyHtml }) => {
    const sample: Record<string, string> = {
      vhName: "Priya Sharma",
      partnerName: "Sunrise Finserv",
      stage: "100 leads",
      payoutStage: "Stage 1",
      amount: "₹5,000",
      date: new Date().toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }),
    };
    return { subject: render(subject, sample, false), html: render(bodyHtml, sample, true) };
  },
});

// ---------- Outbox ----------

export const outbox = query({
  args: { status: v.optional(v.union(v.literal("queued"), v.literal("sent"), v.literal("failed"))) },
  handler: async (ctx, { status }) => {
    await requireThat(ctx, "either", (p) => canEditTemplates(p) || canApproveTemplates(p) || canSeeAll(p), "Branding and leadership");
    const rows = status
      ? await ctx.db.query("emailSends").withIndex("by_status", (q) => q.eq("status", status)).order("desc").take(200)
      : await ctx.db.query("emailSends").order("desc").take(200);
    const names = new Map<string, string>();
    return Promise.all(
      rows.map(async (s) => {
        if (!names.has(s.templateId)) names.set(s.templateId, (await ctx.db.get(s.templateId))?.name ?? "?");
        return { ...s, templateName: names.get(s.templateId)! };
      }),
    );
  },
});

export const retry = mutation({
  args: { id: v.id("emailSends") },
  handler: async (ctx, { id }) => {
    await requireThat(ctx, "either", (p) => canEditTemplates(p) || canSeeAll(p), "Branding");
    const s = await ctx.db.get(id);
    if (!s || s.status === "sent") return;
    await ctx.db.patch(id, { status: "queued", error: undefined });
    await ctx.scheduler.runAfter(0, internal.gmail.send, { sendId: id });
  },
});

// ---------- Used by the Gmail action ----------

/** Claim a queued send for two minutes and return it rendered, or null if it is not sendable now. */
export const claimForSend = internalMutation({
  args: { sendId: v.id("emailSends") },
  handler: async (ctx, { sendId }) => {
    const s = await ctx.db.get(sendId);
    if (!s || s.status !== "queued") return null;
    if (s.leaseUntil && s.leaseUntil > Date.now()) return null; // another sender has it
    const t = await ctx.db.get(s.templateId);
    if (!t || t.status !== "approved") return null;
    await ctx.db.patch(sendId, { leaseUntil: Date.now() + 2 * 60_000 });
    return {
      to: s.to,
      subject: render(t.subject, s.fields ?? {}, false),
      html: render(t.bodyHtml, s.fields ?? {}, true),
      attempts: s.attempts ?? 0,
    };
  },
});

export const recordResult = internalMutation({
  args: {
    sendId: v.id("emailSends"),
    ok: v.boolean(),
    gmailMessageId: v.optional(v.string()),
    error: v.optional(v.string()),
    final: v.boolean(),
  },
  handler: async (ctx, a) => {
    const s = await ctx.db.get(a.sendId);
    if (!s) return;
    const attempts = (s.attempts ?? 0) + 1;
    if (a.ok) {
      const at = Date.now();
      await ctx.db.patch(a.sendId, {
        status: "sent", gmailMessageId: a.gmailMessageId, sentAt: at, error: undefined, attempts, leaseUntil: undefined,
      });
      await markMilestoneEmailed(ctx, a.sendId, at);
    } else {
      await ctx.db.patch(a.sendId, { status: a.final ? "failed" : "queued", error: a.error, attempts, leaseUntil: undefined });
    }
  },
});

/** Cron: pick up queued sends whose template is approved (e.g. after Gmail was configured). */
export const flushQueued = internalMutation({
  args: {},
  handler: async (ctx) => {
    const queued = await ctx.db.query("emailSends").withIndex("by_status", (q) => q.eq("status", "queued")).take(50);
    for (const s of queued) {
      const t = await ctx.db.get(s.templateId);
      if (t?.status === "approved") await ctx.scheduler.runAfter(0, internal.gmail.send, { sendId: s._id });
    }
  },
});
