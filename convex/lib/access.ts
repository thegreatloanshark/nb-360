import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export const APP_ID = "nb360";

/** Roles that see every VH's records (the internal oversight view). */
const OVERSIGHT_ROLES = new Set(["leadership", "branding", "staff", "operations"]);

/** The signed-in person, or null when not signed in / not in people / no NB 360 access. */
export async function currentPerson(ctx: QueryCtx): Promise<Doc<"people"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity?.email) return null;
  const email = identity.email.toLowerCase();
  const person = await ctx.db
    .query("people")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
  if (!person || !person.active || !person.apps.includes(APP_ID)) return null;
  return person;
}

export async function requirePerson(ctx: QueryCtx): Promise<Doc<"people">> {
  const person = await currentPerson(ctx);
  if (!person) throw new ConvexError("You do not have access to NB 360.");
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
  check: (p: Doc<"people">) => boolean,
  what: string,
): Promise<Doc<"people">> {
  const p = await requirePerson(ctx);
  if (!check(p)) throw new ConvexError(`Only ${what} can do this.`);
  return p;
}
