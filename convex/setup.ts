/**
 * Setup, run from the terminal or the Convex dashboard (Functions → setup):
 *
 *   npx convex run setup:seedTemplates
 *   npx convex run setup:addPerson '{"name":"Priya Sharma","email":"priya@nobroker.in","role":"vh","referralsVhKey":"VH-12"}'
 *   npx convex run setup:addPerson '{"name":"…","email":"…","role":"branding"}'
 *   npx convex run setup:addPerson '{"name":"…","email":"…","role":"leadership","isApprover":true}'
 *   npx convex run setup:addPerson '{"name":"…","email":"…","role":"staff","superAdmin":true}'
 *
 * addPerson gives VHs VH360 only, and everyone else NB 360 and VH360 (creating the person if new).
 * Pass "apps" to choose, e.g. ["vh360"] for Branding staff who need only templates.
 * Tickets: give CRM, Payouts, Banking Alliance and Collections people the role "crm", "payouts",
 * "banking_alliance" or "collections". Shivankur Ghosh and Adityaman Patra must be in people to get
 * the 3-days-past-deadline notices.
 * Run it again to update. "access": false removes both. Ben and Huma are not added.
 */
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { role } from "./schema";
import { appId } from "./lib/access";

export const addPerson = internalMutation({
  args: {
    name: v.string(),
    email: v.string(),
    role,
    vertical: v.optional(v.string()),
    isApprover: v.optional(v.boolean()),
    superAdmin: v.optional(v.boolean()),
    referralsVhKey: v.optional(v.string()),
    apps: v.optional(v.array(appId)), // default: VHs ["vh360"], others ["nb360", "vh360"]
    access: v.optional(v.boolean()), // false removes NB 360 and VH360
  },
  handler: async (ctx, a) => {
    const email = a.email.trim().toLowerCase();
    const existing = await ctx.db.query("people").withIndex("by_email", (q) => q.eq("email", email)).unique();
    const ours: string[] = a.access === false ? [] : (a.apps ?? (a.role === "vh" ? ["vh360"] : ["nb360", "vh360"]));
    if (existing) {
      // Keep the person's other hub apps; replace only NB 360 / VH360.
      const apps = new Set(existing.apps.filter((x) => x !== "nb360" && x !== "vh360"));
      for (const x of ours) apps.add(x);
      await ctx.db.patch(existing._id, {
        name: a.name,
        role: a.role,
        vertical: a.vertical ?? existing.vertical,
        isApprover: a.isApprover ?? existing.isApprover,
        superAdmin: a.superAdmin ?? existing.superAdmin,
        referralsVhKey: a.referralsVhKey ?? existing.referralsVhKey,
        apps: [...apps],
        active: true,
      });
      return existing._id;
    }
    return ctx.db.insert("people", {
      name: a.name,
      email,
      role: a.role,
      vertical: a.vertical,
      isApprover: a.isApprover ?? false,
      superAdmin: a.superAdmin,
      referralsVhKey: a.referralsVhKey,
      apps: ours,
      active: true,
    });
  },
});

const wrap = (title: string, body: string) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#111">
  <div style="border-top:6px solid #D80000;padding:20px 0 8px"><strong style="color:#D80000">NoBroker Loans</strong></div>
  <h2 style="margin:8px 0 16px;font-size:20px">${title}</h2>
  ${body}
  <p style="color:#666;font-size:12px;margin-top:28px;border-top:1px solid #eee;padding-top:12px">Sent by NB 360. Questions? Reply to this email.</p>
</div>`;

/** Starter wording, all drafts: Branding edits them and leadership approves before any email goes out. */
const STARTERS = [
  {
    key: "milestone_100_leads", name: "Milestone: 100 leads", audience: "vh" as const,
    subject: "{{partnerName}} has reached 100 leads",
    bodyHtml: wrap("100 leads reached", `<p>Hi {{vhName}},</p><p><strong>{{partnerName}}</strong>, a partner you referred, reached <strong>100 leads</strong> on {{date}}.</p><p>Well done. We will keep you posted as they move to onboarding.</p>`),
  },
  {
    key: "milestone_onboarded", name: "Milestone: onboarded", audience: "vh" as const,
    subject: "{{partnerName}} is onboarded",
    bodyHtml: wrap("Partner onboarded", `<p>Hi {{vhName}},</p><p><strong>{{partnerName}}</strong> was onboarded on {{date}}.</p>`),
  },
  {
    key: "milestone_business", name: "Milestone: first business", audience: "vh" as const,
    subject: "{{partnerName}} has done their first business",
    bodyHtml: wrap("First business", `<p>Hi {{vhName}},</p><p><strong>{{partnerName}}</strong> did their first business on {{date}}.</p>`),
  },
  {
    key: "payout_stage", name: "Payout stage approved", audience: "vh" as const,
    subject: "Payout {{payoutStage}} for {{partnerName}}: {{amount}}",
    bodyHtml: wrap("Payout approved", `<p>Hi {{vhName}},</p><p>Your referral payout for <strong>{{partnerName}}</strong> has reached <strong>{{payoutStage}}</strong>: <strong>{{amount}}</strong>.</p>`),
  },
  {
    key: "catalog_update", name: "Catalog update", audience: "vh" as const,
    subject: "Catalog update: {{bankName}}",
    bodyHtml: wrap("Catalog update", `<p>Hi {{vhName}},</p><p>{{summary}}</p>`),
  },
  {
    key: "creative_delivered", name: "Creative delivered", audience: "vh" as const,
    subject: "Your {{type}} is ready",
    bodyHtml: wrap("Your creative is ready", `<p>Hi {{vhName}},</p><p>Your request "{{brief}}" is done.</p><p><a href="{{link}}">Open it in Drive</a></p>`),
  },
  {
    key: "creative_shared", name: "Creative shared with all VHs", audience: "vh" as const,
    subject: "New from Branding: {{title}}",
    bodyHtml: wrap("New creative", `<p>Hi all,</p><p>{{title}}</p><p><a href="{{link}}">Open it in Drive</a></p>`),
  },
  {
    key: "creative_declined", name: "Creative request declined", audience: "vh" as const,
    subject: "Your creative request was declined",
    bodyHtml: wrap("Request declined", `<p>Hi {{vhName}},</p><p>Your request "{{brief}}" was declined.</p><p>Reason: {{reason}}</p><p>You can raise a new request in NB 360.</p>`),
  },
];

export const seedTemplates = internalMutation({
  args: {},
  handler: async (ctx) => {
    let added = 0;
    for (const t of STARTERS) {
      const exists = await ctx.db.query("emailTemplates").withIndex("by_key", (q) => q.eq("key", t.key)).unique();
      if (exists) continue;
      await ctx.db.insert("emailTemplates", { ...t, status: "draft" });
      added++;
    }
    return { added };
  },
});
