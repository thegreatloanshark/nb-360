import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { milestoneStage } from "./schema";
import { appId, canApprovePayouts, canSeeAll, requirePerson, requireThat } from "./lib/access";
import { queueEmail } from "./lib/outbox";

export const STAGE_LABEL: Record<Doc<"referralMilestones">["stage"], string> = {
  leads_100: "100 leads",
  onboarded: "Onboarded",
  business: "First business",
  paid_out: "Paid out",
};

const TEMPLATE_FOR_STAGE: Record<Doc<"referralMilestones">["stage"], string> = {
  leads_100: "milestone_100_leads",
  onboarded: "milestone_onboarded",
  business: "milestone_business",
  paid_out: "payout_stage",
};

/**
 * Called by the HTTP endpoint (convex/http.ts) for every change Referrals sends.
 * Idempotent: the same partner + stage + payoutStage is stored once.
 */
export const ingest = internalMutation({
  args: {
    vhKey: v.optional(v.string()),
    vhEmail: v.optional(v.string()),
    partnerRef: v.string(),
    partnerName: v.string(),
    stage: milestoneStage,
    payoutStage: v.optional(v.string()),
    amount: v.optional(v.number()),
    reachedAt: v.optional(v.number()),
  },
  handler: async (ctx, a) => {
    const vh = await findVh(ctx, a.vhKey, a.vhEmail);
    if (!vh) {
      return { ok: false as const, error: "unknown_vh", detail: "No active VH in people matches vhKey or vhEmail." };
    }

    const existing = (
      await ctx.db
        .query("referralMilestones")
        .withIndex("by_partnerRef", (q) => q.eq("partnerRef", a.partnerRef))
        .collect()
    ).find((m) => m.stage === a.stage && (m.payoutStage ?? "") === (a.payoutStage ?? ""));
    if (existing) return { ok: true as const, id: existing._id, duplicate: true };

    const reachedAt = a.reachedAt ?? Date.now();
    const id = await ctx.db.insert("referralMilestones", {
      vhId: vh._id,
      partnerRef: a.partnerRef,
      partnerName: a.partnerName,
      stage: a.stage,
      payoutStage: a.payoutStage,
      amount: a.amount,
      reachedAt,
    });

    const label = STAGE_LABEL[a.stage] + (a.payoutStage ? ` (${a.payoutStage})` : "");
    const eventId = await ctx.db.insert("events", {
      sourceApp: "referrals",
      type: "referral.milestone",
      priority: "P0",
      subjectType: "referralMilestone",
      subjectId: id,
      summary: `${a.partnerName} reached ${label} (VH ${vh.name})`,
      payload: { stage: a.stage, payoutStage: a.payoutStage, amount: a.amount, vhId: vh._id },
    });

    if (a.stage === "paid_out") {
      // Paid-out stages wait for the super admin before the VH is emailed.
      const approvalId = await ctx.db.insert("approvals", {
        subjectType: "referralPayout",
        subjectId: id,
        gate: "super_admin",
        status: "pending",
      });
      await ctx.db.patch(id, { approvalId });
    } else {
      await emailVh(ctx, id, eventId);
    }
    return { ok: true as const, id, duplicate: false };
  },
});

async function findVh(ctx: MutationCtx, vhKey?: string, vhEmail?: string) {
  let vh: Doc<"people"> | null = null;
  if (vhKey) {
    vh = await ctx.db
      .query("people")
      .withIndex("by_referralsVhKey", (q) => q.eq("referralsVhKey", vhKey))
      .first();
  }
  if (!vh && vhEmail) {
    vh = await ctx.db
      .query("people")
      .withIndex("by_email", (q) => q.eq("email", vhEmail.toLowerCase()))
      .unique();
  }
  return vh && vh.active && vh.role === "vh" ? vh : null;
}

async function emailVh(ctx: MutationCtx, milestoneId: Id<"referralMilestones">, eventId?: Id<"events">) {
  const m = (await ctx.db.get(milestoneId))!;
  const vh = (await ctx.db.get(m.vhId))!;
  const sendId = await queueEmail(ctx, {
    templateKey: TEMPLATE_FOR_STAGE[m.stage],
    to: [vh.email],
    eventId,
    fields: {
      vhName: vh.name,
      partnerName: m.partnerName,
      stage: STAGE_LABEL[m.stage],
      payoutStage: m.payoutStage ?? "",
      amount: m.amount != null ? `₹${m.amount.toLocaleString("en-IN")}` : "",
      date: new Date(m.reachedAt).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }),
    },
  });
  await ctx.db.patch(milestoneId, { emailSendId: sendId });
}

// ---------- Reads ----------

async function withState(ctx: QueryCtx, m: Doc<"referralMilestones">) {
  const [approval, send] = await Promise.all([
    m.approvalId ? ctx.db.get(m.approvalId) : null,
    m.emailSendId ? ctx.db.get(m.emailSendId) : null,
  ]);
  return {
    ...m,
    approvalStatus: approval?.status ?? null,
    emailStatus: send?.status ?? null,
    emailError: send?.error ?? null,
  };
}

/**
 * VH360: a VH sees their own partners. The internal team can pass vhId to see
 * what that VH sees; without it they get nothing here (NB 360 has the full list).
 * NB 360: every VH's milestones, or one VH's with vhId.
 */
export const list = query({
  args: { app: appId, vhId: v.optional(v.id("people")) },
  handler: async (ctx, { app, vhId }) => {
    const me = app === "nb360" ? await requireThat(ctx, "nb360", canSeeAll, "the internal team") : await requirePerson(ctx, "vh360");
    let rows: Doc<"referralMilestones">[];
    const forVh = (id: Id<"people">) =>
      ctx.db.query("referralMilestones").withIndex("by_vh_stage", (q) => q.eq("vhId", id)).collect();
    if (!canSeeAll(me)) rows = await forVh(me._id);
    else if (vhId) rows = await forVh(vhId);
    else if (app === "nb360") rows = await ctx.db.query("referralMilestones").order("desc").take(500);
    else rows = [];
    const vhNames = new Map<string, string>();
    for (const r of rows) {
      if (!vhNames.has(r.vhId)) vhNames.set(r.vhId, (await ctx.db.get(r.vhId))?.name ?? "?");
    }
    const out = await Promise.all(rows.map((r) => withState(ctx, r)));
    return out
      .map((r) => ({ ...r, vhName: vhNames.get(r.vhId)! }))
      .sort((a, b) => b.reachedAt - a.reachedAt);
  },
});

export const pendingPayouts = query({
  args: {},
  handler: async (ctx) => {
    await requireThat(ctx, "nb360", canApprovePayouts, "the super admin");
    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_gate_status", (q) => q.eq("gate", "super_admin").eq("status", "pending"))
      .collect();
    const out = [];
    for (const a of approvals) {
      const id = ctx.db.normalizeId("referralMilestones", a.subjectId);
      const m = id && (await ctx.db.get(id));
      if (!m) continue;
      const vh = await ctx.db.get(m.vhId);
      out.push({ approvalId: a._id, milestone: m, vhName: vh?.name ?? "?", vhEmail: vh?.email ?? "" });
    }
    return out.sort((a, b) => a.milestone.reachedAt - b.milestone.reachedAt);
  },
});

export const decidePayout = mutation({
  args: { approvalId: v.id("approvals"), approve: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, { approvalId, approve, note }) => {
    const me = await requireThat(ctx, "nb360", canApprovePayouts, "the super admin");
    const a = await ctx.db.get(approvalId);
    if (!a || a.subjectType !== "referralPayout") throw new ConvexError("Approval not found.");
    if (a.status !== "pending") throw new ConvexError("This payout was already decided.");
    await ctx.db.patch(approvalId, {
      status: approve ? "approved" : "rejected",
      decidedBy: me._id,
      decidedAt: Date.now(),
      note,
    });
    const id = ctx.db.normalizeId("referralMilestones", a.subjectId)!;
    const m = (await ctx.db.get(id))!;
    const eventId = await ctx.db.insert("events", {
      sourceApp: "nb360",
      type: approve ? "referral.payout_approved" : "referral.payout_rejected",
      priority: "P0",
      subjectType: "referralMilestone",
      subjectId: id,
      summary: `Payout ${m.payoutStage ?? ""} for ${m.partnerName} ${approve ? "approved" : "rejected"} by ${me.name}`,
      payload: { note, vhId: m.vhId },
    });
    if (approve) await emailVh(ctx, id, eventId);
  },
});
