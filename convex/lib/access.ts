import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Two front ends share this backend:
 *   vh360  what VHs use (their milestones, their feed), plus Branding's email templates and outbox
 *   nb360  the internal team's view of everything and payout approvals, plus everything VH360 offers
 * A person can open an app when its id is in people.apps. VHs never open NB 360.
 */
export type AppId = "nb360" | "vh360";
export const appId = v.union(v.literal("nb360"), v.literal("vh360"));
const NAMES: Record<AppId, string> = { nb360: "NB 360", vh360: "VH360" };

/** Roles that see every VH's records. */
const OVERSIGHT_ROLES = new Set(["leadership", "branding", "staff", "operations"]);

export function hasApp(p: Doc<"people">, app: AppId) {
  if (!p.active || !p.apps.includes(app)) return false;
  if (app === "nb360" && p.role === "vh") return false;
  return true;
}

/** The signed-in person if they may open this app, else null. */
export async function currentPerson(ctx: QueryCtx, app: AppId): Promise<Doc<"people"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity?.email) return null;
  const email = identity.email.toLowerCase();
  const person = await ctx.db
    .query("people")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
  return person && hasApp(person, app) ? person : null;
}

/** "either": shared functions (email templates, outbox) that both apps offer. */
export async function requirePerson(ctx: QueryCtx, app: AppId | "either"): Promise<Doc<"people">> {
  const person =
    app === "either"
      ? ((await currentPerson(ctx, "nb360")) ?? (await currentPerson(ctx, "vh360")))
      : await currentPerson(ctx, app);
  if (!person) throw new ConvexError(app === "either" ? "You do not have access." : `You do not have access to ${NAMES[app]}.`);
  return person;
}

export function canSeeAll(p: Doc<"people">) {
  return OVERSIGHT_ROLES.has(p.role) || !!p.superAdmin;
}
export function canEditTemplates(p: Doc<"people">) {
  return p.role === "branding";
}
export function canApproveTemplates(p: Doc<"people">) {
  return p.isApprover;
}
export function canApprovePayouts(p: Doc<"people">) {
  return !!p.superAdmin;
}

export async function requireThat(
  ctx: QueryCtx,
  app: AppId | "either",
  check: (p: Doc<"people">) => boolean,
  what: string,
): Promise<Doc<"people">> {
  const p = await requirePerson(ctx, app);
  if (!check(p)) throw new ConvexError(`Only ${what} can do this.`);
  return p;
}
