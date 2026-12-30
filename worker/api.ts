/**
 * NB 360's API: the query tickets between CRM, Payouts, Banking Alliance and Collections, and the
 * top notifications. Each function is called as POST /api/<name> with its arguments as JSON.
 * The rules are the ones decided on 15 Dec 2026 (see src/nb360/ticketRules.ts).
 */
import {
  CASE_FIELDS,
  FAMILIES,
  L2_AFTER_DAYS,
  L3_AFTER_DAYS,
  PARTNER_CRM_LABEL,
  ANSWERING,
  PRIORITIES,
  REOPEN_DAYS,
  ROUTES,
  TEAM_LABEL,
  type CaseValues,
  type FamilyCode,
  type Priority,
  type TicketTeam,
  categoriesFor,
  categoryLabel,
  categoryOf,
  familyName,
  familyOf,
  isPriority,
  teamsOfRole,
  ticketNo,
  ticketName,
  passOnTargets,
} from "../src/nb360/ticketRules";
import { attachFiles, checkFiles, filesOf } from "./files";
import { dsaDetails, dsaQuery, insertDsaTicket } from "./dsa";
import type { Vh } from "./vhAuth";
// Imported as a module (not the ambient globals), so the browser code can import this file's types.
import type { D1Database } from "@cloudflare/workers-types/index.ts";

import { addWorkingDays, targetAt, type Calendar } from "./workTime";
import { audit, calendarFor, loadSettings, minimumDays, type Settings } from "./settings";
import { adminTeamsOf, noticeLowRating, routeNew } from "./routing";

export type Env = {
  DB: D1Database;
  /** NB Live (the live-call tool), served at /live. Service binding to the "nb-live" Worker; unset until switched on. */
  NB_LIVE?: { fetch(req: Request): Promise<Response> };
  /** Secret shared with NB Live (its NB360_SHARED_SECRET): lets NB Live read who may host calls (/nb-live/staff). */
  NB_LIVE_SECRET?: string;
  /** Per-visitor limit on the public DSA endpoints. */
  DSA_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** The Clerk app's issuer, e.g. https://evolved-snail-2041.clerk.accounts.dev */
  CLERK_ISSUER?: string;
  /** Secret (wrangler secret / dashboard): the Clerk app's secret key, used only to send invitations. */
  CLERK_SECRET_KEY?: string;
  /** Where an invitation lands: this site's sign-up page. */
  APP_URL?: string;
  /** "1" on the demo site (nb360-demo): made-up data, no sign-in, /demo/personas lists who to view as. */
  DEMO?: string;
  /** Local development and the demo site only: act as this email (or x-dev-email) without signing in. */
  DEV_EMAIL?: string;
  /** The NB Catalog's Supabase project address, e.g. https://<project>.supabase.co: the bank catalog is copied from it. */
  CATALOG_SUPABASE_URL?: string;
  /** Secret: a server key for that project, used only to read the catalog tables. Also read from SUPABASE_SECRET_KEY. */
  CATALOG_SUPABASE_SECRET_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  /** Shared with the NB360 sheet's Apps Script, which posts the directory to /directory/sync. */
  DIRECTORY_SECRET?: string;
  /** Comma-separated: people told of every L3 escalation, on top of the super admins. */
  TICKET_ESCALATION_EMAILS?: string;
  /** R2 bucket nb360-files: ticket attachments. Unset until R2 is switched on; uploads then say so. */
  FILES?: {
    put(key: string, value: Uint8Array, o?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
    get(key: string): Promise<{ body: ReadableStream } | null>;
    delete(keys: string | string[]): Promise<void>;
  };
  /** VH360 sign-in: the Clerk app VHs use (NB Loans Referrals), e.g. https://organic-jennet-2326.clerk.accounts.dev */
  VH_CLERK_ISSUER?: string;
  /** Secret: that Clerk app's secret key, used only to read a signing-in VH's verified email. */
  VH_CLERK_SECRET_KEY?: string;
  /** CreateVE's requester API (its Convex site address). Branding requests are sent there. */
  CREATEVE_API_URL?: string;
  /** Secret: the key CreateVE's requester API takes (CREATEVE_API_KEY on the CreateVE side too). */
  CREATEVE_API_KEY?: string;
  /** Secret: signs CreateVE's stage updates to /createve/webhook (CREATEVE_WEBHOOK_SECRET on the CreateVE side too). */
  CREATEVE_WEBHOOK_SECRET?: string;
  /** Secret: the Branding account (a nobroker.in address on CreateVE's team) that VH and DSA requests go in under. */
  BRANDING_REQUESTER_EMAIL?: string;
  /** Cloudflare Email Service: sends finance emails. Sends nothing until a domain is set up for sending. */
  EMAIL?: {
    send(m: {
      from: { email: string; name: string };
      to: string;
      cc?: string;
      replyTo?: string;
      subject: string;
      text: string;
      html: string;
    }): Promise<{ messageId: string }>;
  };
  /** Secret: the address finance emails come from, on a domain set up for sending in Cloudflare. */
  FINANCE_FROM_EMAIL?: string;
  /** The name finance emails come from. Default: NoBroker Loans Payouts. */
  FINANCE_FROM_NAME?: string;
  /** Where DSAs' replies to finance emails go, if not the sender address. */
  FINANCE_REPLY_TO?: string;
};

/** A refusal the person should see, sent as HTTP 400 with its message. */
export class UserError extends Error {}

import { appsFor, sees, worksInCreateVe, type AccessPerson } from "../src/nb360/access";
import { canReadTracker } from "./banks";
import { canFinance } from "./finance";
export type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: number;
  super_admin: number;
  audit_viewer: number;
  created_at: number;
  invited_at: number | null;
  invite_expires_at: number | null;
  joined_at: number | null;
  image_url: string | null;
  /** JSON list of verticals this person administers (from the NB360 sheet). */
  admin_of: string;
  directory_synced_at: number | null;
  away: number;
  away_note: string | null;
  away_since: number | null;
  /** JSON list of cities from the Team table's Location column. */
  locations: string;
};
/** viewAs: set while a super admin views NB 360 as someone else (read-only); `email` is then that person's. */
export type Ctx = { env: Env; email: string | null; viewAs?: { id: string; name: string } };

/** What a super admin may open while viewing as someone: reads only. Everything else is refused. */
export const VIEW_AS_READS = new Set([
  "people.me", "tickets.list", "tickets.counts", "tickets.get", "tickets.options", "tickets.targets", "tickets.vhs",
  "notifications.mine", "routing.get", "templates.list", "reports.get", "profile.get",
  "registers.options", "incidents.list", "incidents.get", "registers.forTicket", "holds.list", "holds.get", "mis.list", "mis.get", "banks.list", "banks.get", "catalog.list", "tracker.list", "tracker.get",
  "branding.options", "branding.list", "branding.get", "finance.overview", "finance.list", "finance.get", "finance.payouts",
]);

/** The person a super admin is viewing as, or a refusal. */
export async function viewAsTarget(env: Env, email: string, id: string) {
  const real = await personByEmail(env, email);
  if (!real?.active || !real.super_admin) throw new UserError("Only a super admin can view NB 360 as someone else.");
  const target = await one<Person>(env, "SELECT * FROM people WHERE id = ? AND active = 1", id);
  if (!target || target.id === DSA_PERSON) throw new UserError("That person isn't in NB 360 any more.");
  return { real, target };
}

export type TicketRow = {
  id: string;
  number: number;
  raised_by: string;
  from_team: TicketTeam;
  to_team: TicketTeam;
  category: string;
  other_text: string | null;
  case_type: "mis" | "spot" | null;
  subject: string;
  description: string;
  details: string;
  deadline: number;
  status: "open" | "resolved" | "closed" | "deleted";
  waiting_on: "handler" | "raiser";
  parent_id: string | null;
  assignee_id: string | null;
  created_at: number;
  last_activity_at: number;
  closed_at: number | null;
  rating_tat: number | null;
  rating_quality: number | null;
  rating_comment: string | null;
  escalated_at: number | null;
  escalated_by: string | null;
  escalation_reason: string | null;
  overdue_notified_at: number | null;
  ref: string | null;
  dsa_name: string | null;
  dsa_firm: string | null;
  dsa_mobile: string | null;
  dsa_email: string | null;
  dsa_code: string | null;
  vh_code: string | null;
  dsa_city: string | null;
  raised_via: string | null;
  family: string | null;
  priority: Priority;
  ack_due: number | null;
  first_action_due: number | null;
  acknowledged_at: number | null;
  first_action_at: number | null;
  ack_late_notified_at: number | null;
  case_lan: string | null;
  case_bank: string | null;
  case_invoice_no: string | null;
  case_amount: number | null;
  case_date: string | null;
  duplicate_of: string | null;
  resolved_at: number | null;
  resolved_by: string | null;
  resolution: string | null;
  reopened_at: number | null;
  reopen_count: number;
  esc_level: number;
  l2_at: number | null;
  l3_at: number | null;
  external_wait: string | null;
  external_wait_at: number | null;
  unassigned_notified_at: number | null;
  routed: string | null;
  location: string | null;
  deleted_at: number | null;
  deleted_by: string | null;
  delete_reason: string | null;
  merged_into: string | null;
  incident_id: string | null;
};

/** Who this person is for the access map (src/nb360/access.ts): their team, the verticals they run, super admin. */
export const accessOf = (p: Person): AccessPerson => {
  let adminOf: string[] = [];
  try {
    adminOf = JSON.parse(p.admin_of || "[]") as string[];
  } catch {
    adminOf = [];
  }
  return { role: p.role, adminOf, superAdmin: !!p.super_admin };
};

/** Admins of a vertical (column H of the NB360 sheet) act for that ticket team too. */
export const adminTeams = (p: Person): TicketTeam[] => {
  try {
    const list = JSON.parse(p.admin_of || "[]") as string[];
    return [...new Set(list.flatMap((r) => teamsOfRole(r)))];
  } catch {
    return [];
  }
};
const OVERSIGHT_ROLES = new Set(["leadership", "branding", "program_management", "bfa", "staff", "operations"]);
/** Leadership, Branding, Program Management and BFA read every ticket; they act only where they have a team (Leadership: their verticals). */
export const canSeeAll = (p: Person) => OVERSIGHT_ROLES.has(p.role) || !!p.super_admin;
/** City Ops reads the tickets in its own Location(s), as well as the ones it raised. */
export const cityScoped = (p: Person) => p.role === "city_ops" && !p.super_admin;
const placeKey = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ");
export const locationsOf = (p: Person): string[] => {
  try {
    return (JSON.parse(p.locations || "[]") as string[]).filter((x) => typeof x === "string" && x.trim());
  } catch {
    return [];
  }
};
/** Whether a ticket's location is one of this person's cities. */
export const inLocations = (t: { location: string | null }, places: string[]) => {
  if (!t.location || !places.length) return false;
  const mine = new Set(places.map(placeKey));
  return t.location.split(",").some((x) => mine.has(placeKey(x)));
};
/** Super admin ("God mode"): acts for every ticket team, sees everything, closes any ticket. */
const ALL_TEAMS: TicketTeam[] = ["crm", "payouts", "banking_alliance", "collections", "bfa", "program_management"];
const myTeams = (p: Person): TicketTeam[] =>
  p.super_admin ? ALL_TEAMS : [...new Set([...teamsOfRole(p.role), ...adminTeams(p)])];
export const link = (id: string) => `#tickets:${id}`;
export const newId = () => crypto.randomUUID();

// ---------- Database helpers ----------

export async function all<T>(env: Env, sql: string, ...binds: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
}
export async function one<T>(env: Env, sql: string, ...binds: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql).bind(...binds).first<T>();
}
export async function run(env: Env, sql: string, ...binds: unknown[]) {
  await env.DB.prepare(sql).bind(...binds).run();
}

async function personByEmail(env: Env, email: string) {
  return one<Person>(env, "SELECT * FROM people WHERE email = ?", email.toLowerCase());
}

async function currentPerson(ctx: Ctx) {
  if (!ctx.email) return null;
  const p = await personByEmail(ctx.env, ctx.email);
  return p && p.active ? p : null;
}

export async function requireTicketUser(ctx: Ctx) {
  const me = await currentPerson(ctx);
  if (!me) throw new UserError("You do not have access to NB 360.");
  const teams = myTeams(me);
  if (!teams.length && !canSeeAll(me)) throw new UserError("Tickets are for the ticket teams and the people who oversee them.");
  return { me, teams };
}

/**
 * Active people on a ticket team. Collections tickets go to Collections; if nobody is set up as
 * Collections yet, Banking Alliance (its parent function) gets them instead.
 */
export async function teamMembers(env: Env, team: TicketTeam): Promise<string[]> {
  const of = async (role: string) =>
    (await all<{ id: string }>(env, "SELECT id FROM people WHERE role = ? AND active = 1", role)).map((r) => r.id);
  const ids = await of(team);
  return ids.length || team !== "collections" ? ids : of("banking_alliance");
}

/** Active admins of any of these ticket teams (Leadership table, column H), super admins excluded. */
export async function verticalAdmins(env: Env, teams: TicketTeam[]): Promise<string[]> {
  const rows = await all<Person>(env, "SELECT * FROM people WHERE active = 1 AND super_admin = 0 AND admin_of != '[]'");
  return rows.filter((p) => adminTeams(p).some((t) => teams.includes(t))).map((p) => p.id);
}

/** Does this person administer the team (Leadership table, column H), or act everywhere? */
export const isAdminOf = (p: Person, ...teams: TicketTeam[]) => !!p.super_admin || adminTeams(p).some((t) => teams.includes(t));

/** L2: the team's own admins (department admins); the vertical's Leadership admins if the team has none. */
export async function teamAdmins(env: Env, team: TicketTeam): Promise<string[]> {
  const rows = await all<Person>(env, "SELECT * FROM people WHERE active = 1 AND super_admin = 0 AND admin_of != '[]'");
  const of = rows.filter((p) => adminTeams(p).includes(team));
  const own = of.filter((p) => p.role !== "leadership");
  return (own.length ? own : of).map((p) => p.id);
}
/** L3: the vertical's Leadership admins (all its admins if none is Leadership), and every super admin. */
export async function leadershipAdmins(env: Env, team: TicketTeam): Promise<string[]> {
  const rows = await all<Person>(env, "SELECT * FROM people WHERE active = 1 AND super_admin = 0 AND admin_of != '[]'");
  const of = rows.filter((p) => adminTeams(p).includes(team));
  const lead = of.filter((p) => p.role === "leadership");
  return [...(lead.length ? lead : of).map((p) => p.id), ...(await escalationPeople(env))];
}

/** Acknowledge and first-action targets for a ticket raised at `start` to `team`. The clock never resets. */
export function priorityDue(st: Settings, team: TicketTeam, start: number, p: Priority) {
  const c = calendarFor(st, team);
  return { ack: targetAt(c, start, st.priorities[p].ack), first: targetAt(c, start, st.priorities[p].first) };
}
/** The earliest deadline a raiser may set for this query type. */
export function minDeadline(st: Settings, now: number, to: TicketTeam, category: string) {
  const days = minimumDays(st, to, category);
  return days ? addWorkingDays(calendarFor(st, to), now, days) : now;
}
/** When an open ticket past `deadline` reaches L2 and L3. */
export function levelDues(c: Calendar, deadline: number) {
  return { l2: addWorkingDays(c, deadline, L2_AFTER_DAYS), l3: addWorkingDays(c, deadline, L3_AFTER_DAYS) };
}

/** India time, e.g. "Tue 29 Dec, 3:30 pm". */
export const fmtIst = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The family a ticket counts under: stored, or (older tickets) its query type's. */
export const familyOfTicket = (t: TicketRow) => (t.family ?? categoryOf(t.from_team, t.to_team, t.category)?.family ?? null) as FamilyCode | null;

/** The case identifiers on a ticket. */
export const caseOf = (t: TicketRow): CaseValues => ({
  lan: t.case_lan ?? undefined,
  bank: t.case_bank ?? undefined,
  dsaCode: t.dsa_code ?? undefined,
  invoiceNo: t.case_invoice_no ?? undefined,
  amount: t.case_amount === null ? undefined : String(t.case_amount),
  caseDate: t.case_date ?? undefined,
});

/** The answering team did something: the first such moment acknowledges; a reply, pass-on or resolve is also its first action. */
export async function handlerActed(env: Env, t: TicketRow, firstAction: boolean) {
  const now = Date.now();
  await run(
    env,
    `UPDATE tickets SET acknowledged_at = COALESCE(acknowledged_at, ?)${firstAction ? ", first_action_at = COALESCE(first_action_at, ?)" : ""} WHERE id = ?`,
    ...(firstAction ? [now, now] : [now]),
    t.id,
  );
}

/** Raiser and message author of DSA tickets (the public form); never signs in, never notified. */
export const DSA_PERSON = "p_dsa";

/** Top notifications (Wall Kit style): one row per person, shown newest first. */
export async function notify(env: Env, personIds: string[], n: { kind: string; title: string; link: string }) {
  const ids = [...new Set(personIds)].filter((id) => id !== DSA_PERSON);
  if (!ids.length) return;
  const now = Date.now();
  await env.DB.batch(
    ids.map((pid) =>
      env.DB.prepare("INSERT INTO notifications (id, person_id, kind, title, link, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
        newId(),
        pid,
        n.kind,
        n.title,
        n.link,
        now,
      ),
    ),
  );
}

/** Adds a message to a ticket's thread and returns its id. `outside` marks a DSA ('dsa') or VH ('vh:<code>') author. */
export async function addMessage(
  env: Env,
  ticketId: string,
  authorId: string,
  side: "raiser" | "handler",
  kind: string,
  body: string,
  outside: string | null = null,
) {
  const id = newId();
  await run(
    env,
    "INSERT INTO ticket_messages (id, ticket_id, author_id, side, kind, body, created_at, outside_author) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    ticketId,
    authorId,
    side,
    kind,
    body,
    Date.now(),
    outside,
  );
  return id;
}

/**
 * Where a new ticket's case is: the DSA's city, else the ticket it was passed on from, else its raiser's
 * Location (Team table, column D). City Ops reads tickets by this.
 */
export async function setLocation(env: Env, id: string) {
  await run(
    env,
    `UPDATE tickets SET location = COALESCE(
       NULLIF(TRIM(dsa_city), ''),
       (SELECT p.location FROM tickets p WHERE p.id = tickets.parent_id),
       (SELECT group_concat(j.value, ', ') FROM people r, json_each(r.locations) j WHERE r.id = tickets.raised_by))
     WHERE id = ?`,
    id,
  );
}

/**
 * Whose tickets a person's Reports tab covers: super admins, Leadership with no vertical and the read-all roles
 * everything; City Ops its Location(s); Leadership admins their verticals; team admins their teams. Others: none.
 */
export function reportScope(p: Person): { all: true } | { teams: TicketTeam[] } | { places: string[] } | null {
  if (p.super_admin) return { all: true };
  if (cityScoped(p)) return { places: locationsOf(p) };
  const admin = adminTeams(p);
  if (p.role === "leadership" && admin.length) return { teams: admin };
  if (admin.length) return { teams: admin };
  // The Branding team gets a slim NB 360 (Tickets, Branding, Banks and CreateVE): no Reports unless it runs a team.
  if (OVERSIGHT_ROLES.has(p.role) && p.role !== "branding") return { all: true };
  return null;
}

export async function getTicket(env: Env, id: unknown) {
  if (typeof id !== "string") throw new UserError("Ticket not found.");
  return one<TicketRow>(env, "SELECT * FROM tickets WHERE id = ?", id);
}

export function sideOf(t: TicketRow, teams: TicketTeam[], me: Person): "raiser" | "handler" | null {
  // A super admin acts for every team, so on a ticket they raised themselves they are the raiser.
  if (me.super_admin && t.raised_by === me.id) return "raiser";
  if (teams.includes(t.to_team)) return "handler";
  if (teams.includes(t.from_team)) return "raiser";
  return null;
}
export const canView = (t: TicketRow, me: Person, teams: TicketTeam[]) =>
  t.status === "deleted"
    ? !!me.super_admin
    : sideOf(t, teams, me) !== null || canSeeAll(me) || (cityScoped(me) && inLocations(t, locationsOf(me)));
export const detailsOf = (t: TicketRow) => JSON.parse(t.details) as { label: string; value: string }[];

/** A ticket as the list shows it. Names come from one lookup for the whole page. */
export async function summaries(env: Env, rows: TicketRow[]) {
  if (!rows.length) return [];
  const personIds = [...new Set(rows.flatMap((t) => [t.raised_by, t.assignee_id]).filter(Boolean))] as string[];
  const people = new Map(
    (
      await all<{ id: string; name: string; image_url: string | null }>(
        env,
        `SELECT id, name, image_url FROM people WHERE id IN (${personIds.map(() => "?").join(",")})`,
        ...personIds,
      )
    ).map((p) => [p.id, p]),
  );
  const ids = rows.map((t) => t.id);
  const openKids = new Map(
    (
      await all<{ parent_id: string; n: number }>(
        env,
        `SELECT parent_id, COUNT(*) AS n FROM tickets WHERE status IN ('open', 'resolved') AND parent_id IN (${ids.map(() => "?").join(",")}) GROUP BY parent_id`,
        ...ids,
      )
    ).map((r) => [r.parent_id, r.n]),
  );
  const now = Date.now();
  return rows.map((t) => {
    const family = familyOfTicket(t);
    return {
      _id: t.id,
      no: ticketName(t),
      subject: t.subject,
      category: t.category === "other" ? `Other: ${t.other_text ?? ""}` : categoryLabel(t.from_team, t.to_team, t.category),
      family,
      familyName: familyName(family),
      priority: t.priority,
      fromTeam: t.from_team,
      toTeam: t.to_team,
      raiserName: t.from_team === "dsa" ? `${t.dsa_name ?? "DSA"}${t.dsa_firm ? `, ${t.dsa_firm}` : ""} (DSA)` : (people.get(t.raised_by)?.name ?? "?"),
      raiserImage: t.from_team === "dsa" ? null : (people.get(t.raised_by)?.image_url ?? null),
      dsa: t.number < 0 ? { name: t.dsa_name, code: t.dsa_code, vhCode: t.vh_code } : null,
      status: t.status,
      waitingOn: t.waiting_on,
      deadline: t.deadline,
      overdue: t.status === "open" && now > t.deadline,
      ackLate: t.status === "open" && !t.acknowledged_at && t.ack_due !== null && now > t.ack_due,
      level: t.esc_level,
      externalWait: t.external_wait,
      escalated: t.esc_level > 1,
      escalatedByHand: !!t.escalated_by,
      assigneeId: t.assignee_id,
      assigneeName: t.assignee_id ? (people.get(t.assignee_id)?.name ?? "?") : null,
      assigneeImage: t.assignee_id ? (people.get(t.assignee_id)?.image_url ?? null) : null,
      createdAt: t.created_at,
      lastActivityAt: t.last_activity_at,
      partnerCrmId: detailsOf(t).find((d) => d.label === PARTNER_CRM_LABEL)?.value ?? null,
      lan: t.case_lan,
      openChildren: openKids.get(t.id) ?? 0,
      duplicate: !!t.duplicate_of,
      reopenCount: t.reopen_count,
      rating: t.rating_tat === null ? null : { tat: t.rating_tat, quality: t.rating_quality ?? 0, comment: t.rating_comment ?? undefined },
      caseType: t.case_type,
      location: t.location,
      mergedInto: t.merged_into,
    };
  });
}

type View = "inbox" | "raised" | "mine" | "all" | "queue";
type Status = "open" | "resolved" | "closed";

/** Every ticket this person's teams are on (either side), or every ticket for the oversight roles. */
async function scope(env: Env, me: Person, teams: TicketTeam[], view: View, status: Status | null) {
  // Deleted tickets never show in a list; a search (no status) still skips them.
  const st = status ? "status = ?" : "status <> 'deleted'";
  const stBind = status ? [status] : [];
  const marks = (n: number) => Array(n).fill("?").join(",");
  if (view === "all") {
    if (cityScoped(me)) {
      // City Ops: every ticket in its Location(s), and the ones it raised.
      const places = locationsOf(me);
      return (await all<TicketRow>(env, `SELECT * FROM tickets WHERE ${st}`, ...stBind)).filter((t) => inLocations(t, places) || t.raised_by === me.id);
    }
    if (!canSeeAll(me)) throw new UserError("Only the internal team sees every ticket.");
    return all<TicketRow>(env, `SELECT * FROM tickets WHERE ${st}`, ...stBind);
  }
  if (view === "mine") return all<TicketRow>(env, `SELECT * FROM tickets WHERE assignee_id = ? AND ${st}`, me.id, ...stBind);
  if (view === "queue") {
    // The admin's queue: open, unassigned tickets to the teams they run.
    const mine = adminTeamsOf(me);
    if (!mine.length) throw new UserError("The queue is for team admins.");
    return all<TicketRow>(env, `SELECT * FROM tickets WHERE to_team IN (${marks(mine.length)}) AND assignee_id IS NULL AND status = 'open'`, ...mine);
  }
  if (!teams.length) return [];
  const col = view === "inbox" ? "to_team" : "from_team";
  return all<TicketRow>(env, `SELECT * FROM tickets WHERE ${col} IN (${marks(teams.length)}) AND ${st}`, ...teams, ...stBind);
}

/** Matches NBLT000012, 12, the subject, the case identifiers (LAN, invoice, DSA code), or any detail value. */
function matches(t: TicketRow, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const dsa = needle.match(/^dsat-?0*(\d+)/);
  if (dsa) return t.number === -Number(dsa[1]);
  const num = needle.replace(/^nblt-?0*/, "");
  if (/^\d+$/.test(num) && Number(num) === t.number) return true;
  if (t.subject.toLowerCase().includes(needle)) return true;
  if ([t.case_lan, t.case_invoice_no, t.dsa_code, t.case_bank].some((v) => v?.toLowerCase().includes(needle))) return true;
  return detailsOf(t).some((d) => d.value.toLowerCase().includes(needle));
}

/** The raiser, plus their teammates: anyone on the raising team may follow up; only the raiser closes. */
export async function raiserSide(env: Env, t: TicketRow) {
  const team = await teamMembers(env, t.from_team);
  return team.includes(t.raised_by) ? team : [t.raised_by, ...team];
}

export async function escalationPeople(env: Env) {
  // Super admins always; TICKET_ESCALATION_EMAILS (comma-separated) adds anyone else who should hear every L3.
  const emails = (env.TICKET_ESCALATION_EMAILS?.split(",") ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const to: string[] = [];
  for (const email of emails) {
    const p = await personByEmail(env, email);
    if (p?.active) to.push(p.id);
    else console.warn(`Ticket escalation: ${email} is not an active person in NB 360; not notified.`);
  }
  // Every active super admin from the NB360 sheet is told too.
  const supers = await all<{ id: string }>(env, "SELECT id FROM people WHERE active = 1 AND super_admin = 1");
  return [...new Set([...to, ...supers.map((p) => p.id)])];
}

export const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Case identifiers as typed: trimmed, amount as a number, date as YYYY-MM-DD. */
export function cleanCase(c: CaseValues): CaseValues {
  const out: CaseValues = {};
  for (const f of CASE_FIELDS) {
    const v = str((c as Record<string, unknown>)[f.key]).trim().slice(0, 80);
    if (!v) continue;
    if (f.key === "amount") {
      const n = Number(v.replace(/[₹,\s]/g, ""));
      if (!Number.isFinite(n) || n < 0) throw new UserError("Write the amount as a number, e.g. 25000.");
      out.amount = String(n);
    } else if (f.key === "caseDate") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new UserError("Choose the original case date.");
      out.caseDate = v;
    } else out[f.key] = f.key === "bank" ? v : v.toUpperCase();
  }
  return out;
}

/** Open or resolved tickets about the same case (LAN, bank and DSA code all given) or the same invoice number. */
export async function findSimilar(env: Env, c: CaseValues) {
  const k = cleanCase(c);
  const rows: TicketRow[] = [];
  if (k.lan && k.bank && k.dsaCode) {
    rows.push(
      ...(await all<TicketRow>(
        env,
        "SELECT * FROM tickets WHERE status IN ('open', 'resolved') AND case_lan = ? AND lower(case_bank) = lower(?) AND dsa_code = ? ORDER BY created_at LIMIT 10",
        k.lan,
        k.bank,
        k.dsaCode,
      )),
    );
  }
  if (k.invoiceNo) {
    rows.push(...(await all<TicketRow>(env, "SELECT * FROM tickets WHERE status IN ('open', 'resolved') AND case_invoice_no = ? ORDER BY created_at LIMIT 10", k.invoiceNo)));
  }
  return [...new Map(rows.map((t) => [t.id, t])).values()];
}

/** Reopen a closed ticket within 7 days. Ratings are cleared (the thread keeps them); the clock is not reset. */
export async function reopenTicket(env: Env, t: TicketRow, reason: unknown, by: { authorId: string; label: string; outside: string | null }) {
  if (t.status !== "closed" || !t.closed_at) throw new UserError("Only a closed ticket can be reopened.");
  if (Date.now() - t.closed_at > REOPEN_DAYS * 86_400_000) throw new UserError(`Tickets can be reopened within ${REOPEN_DAYS} days of closing. Raise a new one.`);
  const why = str(reason).trim();
  if (!why) throw new UserError("Say why it needs reopening.");
  const now = Date.now();
  await run(
    env,
    `UPDATE tickets SET status = 'open', waiting_on = 'handler', closed_at = NULL, rating_tat = NULL, rating_quality = NULL, rating_comment = NULL,
       reopened_at = ?, reopen_count = reopen_count + 1, last_activity_at = ? WHERE id = ?`,
    now,
    now,
    t.id,
  );
  await addMessage(env, t.id, by.authorId, "raiser", "reopened", `Reopened by ${by.label}: ${why}`, by.outside);
  await audit(env, { actorId: by.authorId === DSA_PERSON ? null : by.authorId, actorLabel: by.label, action: "ticket.reopen", ticketId: t.id, target: ticketName(t), old: "Closed", new: "Open", note: why });
  await notify(env, t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team), {
    kind: "ticket.reopened",
    title: `${ticketName(t)} reopened by ${by.label}: ${why}`,
    link: link(t.id),
  });
}

/** Moves a ticket up to L2 (team admin) or L3 (Leadership admin and super admins), by hand or on the timer. */
export async function raiseLevel(env: Env, t: TicketRow, level: number, how: { by?: Person; why?: string; side?: "raiser" | "handler" }) {
  const now = Date.now();
  const col = level === 2 ? "l2_at" : "l3_at";
  await run(
    env,
    `UPDATE tickets SET esc_level = ?, ${col} = ?, escalated_at = COALESCE(escalated_at, ?), escalated_by = COALESCE(escalated_by, ?),
       escalation_reason = COALESCE(?, escalation_reason), last_activity_at = ? WHERE id = ?`,
    level,
    now,
    now,
    how.by?.id ?? null,
    how.why ?? null,
    now,
    t.id,
  );
  const target = level === 2 ? `L2 (${TEAM_LABEL[t.to_team]} admin)` : "L3 (Leadership)";
  const days = Math.max(0, Math.floor((now - t.deadline) / 86_400_000));
  if (how.by) await addMessage(env, t.id, how.by.id, how.side ?? "raiser", "escalated", `Escalated to ${target}: ${how.why}`);
  else await addMessage(env, t.id, DSA_PERSON, "handler", "escalated", `Escalated to ${target}: past its deadline by ${days} day${days === 1 ? "" : "s"}.`);
  await audit(env, { actor: how.by ?? null, actorLabel: "NB 360 (automatic)", action: "ticket.escalate", ticketId: t.id, target: ticketName(t), old: `L${t.esc_level}`, new: `L${level}`, note: how.why ?? "Past its deadline" });
  const to = level === 2 ? await teamAdmins(env, t.to_team) : await leadershipAdmins(env, t.to_team);
  const others = how.by ? [...(t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team)), ...(how.side === "handler" ? await raiserSide(env, t) : [])] : t.assignee_id ? [t.assignee_id] : [];
  await notify(env, [...to, ...others].filter((p) => p !== how.by?.id), {
    kind: "ticket.escalated",
    title: `${ticketName(t)} escalated to ${target} (${TEAM_LABEL[t.from_team]} → ${TEAM_LABEL[t.to_team]})${how.by ? ` by ${how.by.name}: ${how.why}` : `: ${days} days past its deadline`}`,
    link: link(t.id),
  });
}

// ---------- The API ----------

export const handlers = {
  /** Who is signed in and what they may do. */
  "people.me": async (ctx: Ctx, _a: Record<string, never>) => {
    const p = await currentPerson(ctx);
    if (!p) return { access: false as const, email: ctx.email ?? "" };
    if (!p.joined_at) await run(ctx.env, "UPDATE people SET joined_at = ? WHERE id = ?", Date.now(), p.id);
    return {
      access: true as const,
      person: { _id: p.id, name: p.name, email: p.email, role: p.role, imageUrl: p.image_url },
      ticketTeams: myTeams(p),
      adminTeams: adminTeamsOf(p),
      away: { away: !!p.away, note: p.away_note },
      can: {
        seeAll: canSeeAll(p) || cityScoped(p),
        superAdmin: !!p.super_admin,
        audit: !!p.audit_viewer && !ctx.viewAs,
        reports: reportScope(p) !== null,
        tracker: canReadTracker(p),
        finance: canFinance(p),
        incidents: sees(accessOf(p), "incidents"),
        registers: sees(accessOf(p), "registers"),
        createve: worksInCreateVe(accessOf(p)),
      },
      apps: appsFor(accessOf(p)),
      locations: locationsOf(p),
      cityScoped: cityScoped(p),
      viewingAs: ctx.viewAs ? { by: ctx.viewAs.name } : null,
    };
  },

  "tickets.list": async (
    ctx: Ctx,
    a: { view: View; status?: Status; search?: string; sort?: "deadline" | "updated" | "created" | "priority"; page?: number; pageSize?: number },
  ) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!["inbox", "raised", "mine", "all", "queue"].includes(a.view)) throw new UserError("Unknown view.");
    const search = str(a.search).trim();
    const status: Status = a.status === "closed" || a.status === "resolved" ? a.status : "open";
    // A search looks through every status: people search by ID to find old ones.
    const rows = (await scope(ctx.env, me, teams, a.view, search ? null : status)).filter((t) => matches(t, search));
    const now = Date.now();
    const sort = a.sort ?? "deadline";
    rows.sort((x, y) => {
      if (sort === "updated") return y.last_activity_at - x.last_activity_at;
      if (sort === "created") return y.created_at - x.created_at;
      if (sort === "priority") return x.priority.localeCompare(y.priority) || x.deadline - y.deadline;
      // Deadline: open before closed, overdue first, then soonest.
      const open = Number(y.status === "open") - Number(x.status === "open");
      const late = Number(y.status === "open" && now > y.deadline) - Number(x.status === "open" && now > x.deadline);
      return open || late || x.deadline - y.deadline;
    });
    const pageSize = Math.min(Math.max(Math.floor(a.pageSize ?? 10), 5), 100);
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.min(Math.max(Math.floor(a.page ?? 1), 1), pages);
    const slice = rows.slice((page - 1) * pageSize, page * pageSize);
    return { rows: await summaries(ctx.env, slice), total: rows.length, page, pages, pageSize };
  },

  /** The tiles above the list. */
  "tickets.counts": async (ctx: Ctx, _a: Record<string, never>) => {
    const { me, teams } = await requireTicketUser(ctx);
    const now = Date.now();
    const open = teams.length
      ? [...(await scope(ctx.env, me, teams, "inbox", "open")), ...(await scope(ctx.env, me, teams, "raised", "open"))]
      : await scope(ctx.env, me, teams, "all", "open");
    const unique = [...new Map(open.map((t) => [t.id, t])).values()];
    const toConfirm = teams.length ? (await scope(ctx.env, me, teams, "raised", "resolved")).filter((t) => t.raised_by === me.id || teams.includes(t.from_team)) : [];
    return {
      open: unique.length,
      overdue: unique.filter((t) => now > t.deadline).length,
      waitingOnMe: unique.filter(
        (t) => (teams.includes(t.to_team) && t.waiting_on === "handler") || (teams.includes(t.from_team) && t.waiting_on === "raiser"),
      ).length,
      mine: (await scope(ctx.env, me, teams, "mine", "open")).length,
      inbox: unique.filter((t) => teams.includes(t.to_team)).length,
      toConfirm: toConfirm.length,
      queue: adminTeamsOf(me).length ? (await scope(ctx.env, me, teams, "queue", "open")).length : null,
    };
  },

  "tickets.get": async (ctx: Ctx, { id }: { id: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t || !canView(t, me, teams)) return null;
    const messages = await all<{
      id: string;
      author_id: string;
      side: string;
      kind: string;
      body: string;
      created_at: number;
      author_name: string | null;
      author_image: string | null;
      outside_author: string | null;
    }>(
      ctx.env,
      `SELECT m.*, p.name AS author_name, p.image_url AS author_image FROM ticket_messages m LEFT JOIN people p ON p.id = m.author_id
       WHERE m.ticket_id = ? ORDER BY m.created_at`,
      t.id,
    );
    const raiser = await one<Person>(ctx.env, "SELECT * FROM people WHERE id = ?", t.raised_by);

    // Linked tickets, only those this person may see (CRM never sees Payouts' tickets to Banking Alliance).
    const parent = t.parent_id ? await getTicket(ctx.env, t.parent_id) : null;
    const children = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE parent_id = ? AND status <> 'deleted' ORDER BY created_at", t.id);
    const dupOf = t.duplicate_of ? await getTicket(ctx.env, t.duplicate_of) : null;
    const dups = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE (duplicate_of = ? OR merged_into = ?) AND status <> 'deleted' ORDER BY created_at", t.id, t.id);
    const mergedInto = t.merged_into ? await getTicket(ctx.env, t.merged_into) : null;
    const relation = (l: TicketRow) =>
      (l.id === parent?.id ? "parent" : l.id === mergedInto?.id ? "merged_into" : l.merged_into === t.id ? "merged" : l.id === dupOf?.id ? "duplicate_of" : l.duplicate_of === t.id ? "duplicate" : "child") as
        | "merged_into"
        | "merged"
        | "parent"
        | "child"
        | "duplicate_of"
        | "duplicate";
    const visibleLinks = [...new Map([...(parent ? [parent] : []), ...(mergedInto ? [mergedInto] : []), ...children, ...(dupOf ? [dupOf] : []), ...dups].map((l) => [l.id, l])).values()].filter((l) => canView(l, me, teams));
    const linked = (await summaries(ctx.env, visibleLinks)).map((s) => ({ ...s, relation: relation(visibleLinks.find((l) => l.id === s._id)!) }));

    const side = sideOf(t, teams, me);
    const live = t.status === "open" || t.status === "resolved";
    const assignable =
      side === "handler" && live
        ? await Promise.all(
            [...new Set([...(await teamMembers(ctx.env, t.to_team)), ...(me.super_admin ? [me.id] : [])])].map(async (pid) => {
              const p = await one<{ name: string; away: number }>(ctx.env, "SELECT name, away FROM people WHERE id = ?", pid);
              return { _id: pid, name: p?.name ?? "?", away: !!p?.away };
            }),
          )
        : [];
    const [summary] = await summaries(ctx.env, [t]);
    const files = await filesOf(ctx.env, t.id);
    const vh = t.vh_code ? await one<Vh>(ctx.env, "SELECT * FROM vhs WHERE dsa_code = ?", t.vh_code) : null;
    // Messages from outside NoBroker: the DSA, or their VH answering for them.
    const outsideName = (o: string | null) =>
      o === "dsa" ? `${t.dsa_name ?? "DSA"} (DSA)` : o?.startsWith("vh:") ? `${vh?.name ?? "VH"} (VH)` : null;
    const resolvedBy = t.resolved_by ? await one<{ name: string }>(ctx.env, "SELECT name FROM people WHERE id = ?", t.resolved_by) : null;
    let resolution: { evidence: { label: string; value: string }[]; note: string } | null = null;
    try {
      resolution = t.resolution ? JSON.parse(t.resolution) : null;
    } catch {}
    const isRaiser = t.raised_by === me.id || !!me.super_admin;
    const reopenable = t.status === "closed" && !!t.closed_at && Date.now() - t.closed_at < REOPEN_DAYS * 86_400_000;
    return {
      ticket: {
        ...summary,
        description: t.description,
        details: detailsOf(t),
        case: caseOf(t),
        otherText: t.other_text,
        raisedBy: t.raised_by,
        raiserEmail: t.from_team === "dsa" ? [t.dsa_mobile, t.dsa_email].filter(Boolean).join(" · ") : (raiser?.email ?? ""),
        createdAt: t.created_at,
        closedAt: t.closed_at,
        escalationReason: t.escalation_reason,
        ackDue: t.ack_due,
        firstActionDue: t.first_action_due,
        acknowledgedAt: t.acknowledged_at,
        firstActionAt: t.first_action_at,
        l2At: t.l2_at,
        l3At: t.l3_at,
        // When an open ticket would move up, as dates only.
        levelDue: t.status === "open" && t.to_team !== "dsa" ? levelDues(calendarFor(await loadSettings(ctx.env), t.to_team), t.deadline) : null,
        resolvedAt: t.resolved_at,
        resolvedByName: resolvedBy?.name ?? null,
        resolution,
        files: files[""] ?? [],
        deleted: t.status === "deleted" ? { at: t.deleted_at, reason: t.delete_reason ?? "" } : null,
        // DSA tickets: who the DSA is, their VH, and the reference the DSA and VH use.
        outside:
          t.number < 0
            ? {
                ref: t.ref,
                dsaName: t.dsa_name ?? "",
                dsaCode: t.dsa_code ?? "",
                dsaMobile: t.dsa_mobile ?? "",
                dsaEmail: t.dsa_email ?? "",
                dsaCity: t.dsa_city ?? "",
                vhName: vh?.name ?? null,
                vhMobile: vh?.mobile ?? null,
                raisedVia: t.raised_via,
              }
            : null,
      },
      messages: messages.map((m) => ({
        _id: m.id,
        _creationTime: m.created_at,
        authorId: m.author_id,
        side: m.side as "raiser" | "handler",
        kind: m.kind,
        body: m.body,
        // Notes NB 360 writes itself (escalations, deadline alerts) are stored under the DSA stand-in, with no outside author.
        authorName: outsideName(m.outside_author) ?? (m.author_id === DSA_PERSON ? "NB 360" : m.author_name) ?? "?",
        authorImage: m.outside_author ? null : m.author_image,
        files: files[m.id] ?? [],
      })),
      linked,
      me: {
        side,
        canReply: live && side !== null,
        canClose: t.status === "open" && isRaiser,
        canResolve: t.status === "open" && side === "handler" && t.to_team !== "dsa",
        canConfirm: t.status === "resolved" && isRaiser,
        canReopen: reopenable && (isRaiser || isAdminOf(me, t.to_team, t.from_team)),
        canSetPriority: live && isAdminOf(me, t.to_team),
        canSetDeadline: t.status === "open" && isAdminOf(me, t.to_team, t.from_team),
        canMarkExternal: t.status === "open" && side === "handler",
        canPassOn: t.status === "open" && side === "handler" && passOnTargets(t.from_team, t.to_team).length > 0,
        passOnTo: passOnTargets(t.from_team, t.to_team).map((x) => TEAM_LABEL[x]),
        canAssign: assignable.length > 0,
        escalateTo: t.status === "open" && side !== null && t.esc_level < 3 ? t.esc_level + 1 : null,
        evidence: familyOf(familyOfTicket(t))?.evidence ?? ["Resolution note"],
        filesEnabled: !!ctx.env.FILES,
        // A staff-only note: anyone who can read the ticket. DSAs and VHs never see it.
        canNote: t.status !== "deleted",
        canDelete: !!me.super_admin && t.status !== "deleted",
        canMerge: !!me.super_admin && live,
        id: me.id,
      },
      assignable,
    };
  },

  /** What the "Raise a ticket" form offers this person. */
  "tickets.options": async (ctx: Ctx, _a: Record<string, never>) => {
    const { teams } = await requireTicketUser(ctx);
    return {
      teams: teams.map((from) => ({
        from,
        label: TEAM_LABEL[from],
        to: ROUTES[from].map((to) => ({ to, label: TEAM_LABEL[to], categories: categoriesFor(from, to) })),
      })),
      families: FAMILIES,
      priorities: PRIORITIES,
    };
  },

  /** The dates a new ticket would get, so the form shows dates and not the rules behind them. */
  "tickets.targets": async (ctx: Ctx, a: { toTeam: TicketTeam; category?: string; priority?: Priority }) => {
    await requireTicketUser(ctx);
    if (!ANSWERING.includes(a?.toTeam)) return null;
    const st = await loadSettings(ctx.env);
    const now = Date.now();
    const p = isPriority(a.priority) ? a.priority : "P2";
    const due = priorityDue(st, a.toTeam, now, p);
    return { ackDue: due.ack, firstActionDue: due.first, earliest: a.category ? minDeadline(st, now, a.toTeam, a.category) : now };
  },

  /** Open tickets about the same case (LAN, bank and DSA code) or the same invoice, so the raiser can add to one. */
  "tickets.similar": async (ctx: Ctx, a: CaseValues) => {
    const { me, teams } = await requireTicketUser(ctx);
    const rows = await findSimilar(ctx.env, a);
    return (await summaries(ctx.env, rows)).map((s) => ({ ...s, canOpen: canView(rows.find((r) => r.id === s._id)!, me, teams) }));
  },

  "tickets.create": async (
    ctx: Ctx,
    a: {
      fromTeam: TicketTeam;
      toTeam: TicketTeam;
      category: string;
      family?: string;
      otherText?: string;
      caseType?: "mis" | "spot";
      subject: string;
      description: string;
      details: { label: string; value: string }[];
      case?: CaseValues;
      priority?: Priority;
      deadline: number;
      parentId?: string;
      duplicateOf?: string;
    },
  ) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!teams.includes(a.fromTeam)) throw new UserError(`You can't raise tickets for ${TEAM_LABEL[a.fromTeam] ?? "that team"}.`);
    if (!ROUTES[a.fromTeam]?.includes(a.toTeam)) {
      throw new UserError(`${TEAM_LABEL[a.fromTeam]} raises tickets to ${ROUTES[a.fromTeam].map((t) => TEAM_LABEL[t]).join(", ")} only.`);
    }
    const cat = categoriesFor(a.fromTeam, a.toTeam).find((c) => c.key === a.category);
    if (!cat) throw new UserError("Choose a query type.");
    const family = (cat.family ?? FAMILIES.find((f) => f.code === a.family)?.code) as FamilyCode | undefined;
    if (!family) throw new UserError('Choose the area this "Other" query is about.');
    const otherText = str(a.otherText).trim();
    if (a.category === "other" && !otherText) throw new UserError('Describe the issue for "Other".');
    const subject = str(a.subject).trim();
    if (!subject) throw new UserError("Add a subject.");
    const details = (Array.isArray(a.details) ? a.details : [])
      .map((d) => ({ label: str(d?.label).trim(), value: str(d?.value).trim() }))
      .filter((d) => d.label && d.value);
    const kase = cleanCase(a.case ?? {});
    for (const need of cat.needs ?? []) {
      if (!kase[need]) throw new UserError(`Add the ${CASE_FIELDS.find((f) => f.key === need)!.label} for this query type.`);
    }
    const priority: Priority = isPriority(a.priority) ? a.priority : "P2";
    if (typeof a.deadline !== "number" || !Number.isFinite(a.deadline)) throw new UserError("Set a deadline.");
    const now = Date.now();
    if (a.deadline < now - 60_000) throw new UserError("The deadline can't be in the past.");
    const st = await loadSettings(ctx.env);
    const earliest = minDeadline(st, now, a.toTeam, a.category);
    if (!me.super_admin && a.deadline < earliest - 60_000) throw new UserError(`The earliest deadline for this query type is ${fmtIst(earliest)}.`);
    const caseType = a.caseType === "mis" || a.caseType === "spot" ? a.caseType : (cat.caseType ?? null);

    let parent: TicketRow | null = null;
    if (a.parentId) {
      parent = await getTicket(ctx.env, a.parentId);
      if (
        !parent ||
        parent.status !== "open" ||
        parent.to_team !== a.fromTeam ||
        !teams.includes(a.fromTeam) ||
        !passOnTargets(parent.from_team, parent.to_team).includes(a.toTeam)
      ) {
        throw new UserError("You can only pass on an open ticket your team is handling, to the teams offered.");
      }
    }
    let duplicateOf: string | null = null;
    if (a.duplicateOf) {
      const d = await getTicket(ctx.env, a.duplicateOf);
      if (!d || d.status === "closed") throw new UserError("The matching ticket is closed now. Raise it again without linking.");
      duplicateOf = d.id;
    }

    const id = newId();
    const due = priorityDue(st, a.toTeam, now, priority);
    // The number is taken in the same statement as the insert, so two tickets never share one.
    const row = await one<{ number: number }>(
      ctx.env,
      `INSERT INTO tickets (id, number, raised_by, from_team, to_team, category, other_text, case_type, subject, description,
         details, deadline, status, waiting_on, parent_id, created_at, last_activity_at, family, priority, ack_due, first_action_due,
         case_lan, case_bank, dsa_code, case_invoice_no, case_amount, case_date, duplicate_of, vh_code)
       VALUES (?, (SELECT MAX(COALESCE(MAX(number), 0), 0) + 1 FROM tickets), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'handler', ?, ?, ?,
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING number`,
      id,
      me.id,
      a.fromTeam,
      a.toTeam,
      a.category,
      a.category === "other" ? otherText : null,
      caseType,
      subject,
      str(a.description).trim(),
      JSON.stringify(details),
      a.deadline,
      parent?.id ?? null,
      now,
      now,
      family,
      priority,
      due.ack,
      due.first,
      kase.lan ?? null,
      kase.bank ?? null,
      kase.dsaCode ?? null,
      kase.invoiceNo ?? null,
      kase.amount === undefined ? null : Number(kase.amount),
      kase.caseDate ?? null,
      duplicateOf,
      parent?.vh_code ?? null,
    );
    const number = row!.number;

    if (parent) {
      await addMessage(ctx.env, parent.id, me.id, "handler", "passed_on", `Passed on to ${TEAM_LABEL[a.toTeam]}.`);
      await run(ctx.env, "UPDATE tickets SET last_activity_at = ? WHERE id = ?", now, parent.id);
      await handlerActed(ctx.env, parent, true);
    }
    if (duplicateOf) await addMessage(ctx.env, id, me.id, "raiser", "linked", "Raised although an open ticket matches the same case; linked to it.");

    await setLocation(ctx.env, id);
    await routeNew(ctx.env, id, `${priority === "P2" ? "" : `${priority} `}${ticketNo(number)} from ${TEAM_LABEL[a.fromTeam]}: ${subject}`);
    if (priority === "P0") {
      await notify(ctx.env, [...(await teamAdmins(ctx.env, a.toTeam)), ...(await leadershipAdmins(ctx.env, a.toTeam))].filter((p) => p !== me.id), {
        kind: "ticket.p0",
        title: `P0 ${ticketNo(number)} to ${TEAM_LABEL[a.toTeam]} from ${me.name}: ${subject}`,
        link: link(id),
      });
    }
    return id;
  },

  "tickets.reply": async (ctx: Ctx, { id, body, files }: { id: string; body: string; files?: { id: string; claim: string }[] }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    const side = sideOf(t, teams, me);
    if (!side) throw new UserError("Only the two teams on this ticket can reply.");
    if (t.status === "closed") throw new UserError("This ticket is closed. Reopen it or raise a new one.");
    const text = str(body).trim();
    const hasFiles = Array.isArray(files) && files.length > 0;
    if (!text && !hasFiles) throw new UserError("Write a reply or attach a file.");
    await checkFiles(ctx.env, files);
    const mid = await addMessage(ctx.env, t.id, me.id, side, "message", text || "(files attached)");
    await attachFiles(ctx.env, t.id, mid, files, me.id);
    // Nobody picked it up yet: the first person on the handling team to reply owns it.
    const takeOwner = side === "handler" && !t.assignee_id;
    await run(
      ctx.env,
      "UPDATE tickets SET waiting_on = ?, last_activity_at = ?, assignee_id = ? WHERE id = ?",
      side === "handler" ? "raiser" : "handler",
      Date.now(),
      takeOwner ? me.id : t.assignee_id,
      t.id,
    );
    if (side === "handler") await handlerActed(ctx.env, t, true);
    const to = side === "handler" ? await raiserSide(ctx.env, t) : t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team);
    await notify(
      ctx.env,
      to.filter((p) => p !== me.id),
      {
        kind: "ticket.reply",
        title: `${ticketName(t)}: ${side === "handler" ? TEAM_LABEL[t.to_team] : TEAM_LABEL[t.from_team]} replied`,
        link: link(t.id),
      },
    );
    return null;
  },

  /** CRM asks a DSA: the question lands with the DSA's VH in VH360 (and the DSA can follow it by reference). */
  "tickets.askDsa": async (
    ctx: Ctx,
    a: { vhCode: string; dsa: { name: string; code: string; mobile: string; email: string; city: string }; category: string; otherText?: string; subject: string; description: string; details?: { label: string; value: string }[]; deadline: number; files?: { id: string; claim: string }[] },
  ) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!teams.includes("crm")) throw new UserError("Only CRM can ask a DSA.");
    const vh = await one<Vh>(ctx.env, "SELECT * FROM vhs WHERE dsa_code = ? AND active = 1", str(a?.vhCode));
    if (!vh) throw new UserError("Choose the DSA's VH.");
    const dsa = dsaDetails(a?.dsa ?? {});
    const q = dsaQuery("crm", "dsa", a);
    if (typeof a.deadline !== "number" || !Number.isFinite(a.deadline)) throw new UserError("Set a deadline.");
    if (a.deadline < Date.now() - 60_000) throw new UserError("The deadline can't be in the past.");
    const t = await insertDsaTicket(ctx.env, { raisedBy: me.id, from: "crm", to: "dsa", vh, dsa, via: "crm", q, deadline: a.deadline, files: a.files, uploader: me.id });
    return { id: t.id, ref: t.ref };
  },

  /** Active VHs, for "Ask a DSA" (CRM). */
  "tickets.vhs": async (ctx: Ctx, _a: Record<string, never>) => {
    const { teams } = await requireTicketUser(ctx);
    if (!teams.includes("crm")) return null;
    return {
      vhs: await all<{ code: string; name: string }>(ctx.env, "SELECT dsa_code AS code, name FROM vhs WHERE active = 1 AND role IN ('vh', 'team') ORDER BY name"),
      categories: categoriesFor("crm", "dsa"),
      filesEnabled: !!ctx.env.FILES,
    };
  },

  /** The answering team says it is fixed, with the evidence the family needs. The raiser then confirms (closes) or says it isn't. */
  "tickets.resolve": async (ctx: Ctx, a: { id: string; evidence: { label: string; value: string }[]; note?: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (sideOf(t, teams, me) !== "handler" || t.to_team === "dsa") throw new UserError(`Only ${TEAM_LABEL[t.to_team]} marks this ticket resolved.`);
    if (t.status !== "open") throw new UserError("Only an open ticket can be marked resolved.");
    const want = familyOf(familyOfTicket(t))?.evidence ?? ["Resolution note"];
    const given = new Map((Array.isArray(a.evidence) ? a.evidence : []).map((e) => [str(e?.label), str(e?.value).trim()]));
    const evidence = want.map((label) => ({ label, value: given.get(label) ?? "" }));
    const missing = evidence.find((e) => !e.value);
    if (missing) throw new UserError(`Add the evidence: ${missing.label}.`);
    const note = str(a.note).trim();
    const now = Date.now();
    await run(
      ctx.env,
      "UPDATE tickets SET status = 'resolved', waiting_on = 'raiser', resolved_at = ?, resolved_by = ?, resolution = ?, last_activity_at = ?, assignee_id = COALESCE(assignee_id, ?) WHERE id = ?",
      now,
      me.id,
      JSON.stringify({ evidence, note }),
      now,
      me.id,
      t.id,
    );
    await handlerActed(ctx.env, t, true);
    await addMessage(ctx.env, t.id, me.id, "handler", "resolved", `Marked resolved. ${evidence.map((e) => `${e.label}: ${e.value}`).join("; ")}.${note ? ` ${note}` : ""}`);
    await notify(ctx.env, (await raiserSide(ctx.env, t)).filter((p) => p !== me.id), {
      kind: "ticket.resolved",
      title: `${ticketName(t)} marked resolved by ${TEAM_LABEL[t.to_team]}: confirm and close it, or say it isn't fixed`,
      link: link(t.id),
    });
    return null;
  },

  /** The raiser says a resolved ticket isn't fixed: it goes back to the answering team. */
  "tickets.reject": async (ctx: Ctx, a: { id: string; reason: string }) => {
    const { me } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (t.raised_by !== me.id && !me.super_admin) throw new UserError("Only the person who raised this ticket can say it isn't fixed.");
    if (t.status !== "resolved") throw new UserError("This ticket isn't waiting for your confirmation.");
    const why = str(a.reason).trim();
    if (!why) throw new UserError("Say what is still wrong.");
    await run(ctx.env, "UPDATE tickets SET status = 'open', waiting_on = 'handler', last_activity_at = ? WHERE id = ?", Date.now(), t.id);
    await addMessage(ctx.env, t.id, me.id, "raiser", "rejected", `Not resolved: ${why}`);
    await notify(ctx.env, t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team), {
      kind: "ticket.rejected",
      title: `${ticketName(t)} is not resolved, says ${me.name}: ${why}`,
      link: link(t.id),
    });
    return null;
  },

  /** Within 7 days of closing: the raiser, the answering team's admin, the verticals' Leadership admins or a super admin. */
  "tickets.reopen": async (ctx: Ctx, a: { id: string; reason: string }) => {
    const { me } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (t.raised_by !== me.id && !isAdminOf(me, t.to_team, t.from_team)) throw new UserError("Only the raiser or an admin can reopen this ticket.");
    await reopenTicket(ctx.env, t, a.reason, { authorId: me.id, label: me.name, outside: null });
    return null;
  },

  /** The answering team's admin (or a super admin) changes the priority, with a reason. */
  "tickets.setPriority": async (ctx: Ctx, a: { id: string; priority: Priority; reason: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (!isAdminOf(me, t.to_team)) throw new UserError(`Only the ${TEAM_LABEL[t.to_team]} admin changes the priority.`);
    if (t.status === "closed") throw new UserError("This ticket is closed.");
    if (!isPriority(a.priority)) throw new UserError("Choose a priority.");
    if (a.priority === t.priority) return null;
    const why = str(a.reason).trim();
    if (!why) throw new UserError("Say why the priority changes.");
    // Targets count from when the ticket was raised: the clock never resets.
    const due = priorityDue(await loadSettings(ctx.env), t.to_team, t.created_at, a.priority);
    await run(
      ctx.env,
      "UPDATE tickets SET priority = ?, ack_due = ?, first_action_due = ?, ack_late_notified_at = NULL, last_activity_at = ? WHERE id = ?",
      a.priority,
      due.ack,
      due.first,
      Date.now(),
      t.id,
    );
    await addMessage(ctx.env, t.id, me.id, sideOf(t, teams, me) ?? "handler", "priority", `Priority ${t.priority} → ${a.priority}: ${why}`);
    await audit(ctx.env, { actor: me, action: "ticket.priority", ticketId: t.id, target: ticketName(t), old: t.priority, new: a.priority, note: why });
    const to = [...(await raiserSide(ctx.env, t)), ...(t.assignee_id ? [t.assignee_id] : [])];
    if (a.priority === "P0") to.push(...(await teamAdmins(ctx.env, t.to_team)), ...(await leadershipAdmins(ctx.env, t.to_team)));
    await notify(ctx.env, to.filter((p) => p !== me.id), {
      kind: a.priority === "P0" ? "ticket.p0" : "ticket.priority",
      title: `${ticketName(t)} is now ${a.priority} (was ${t.priority}): ${why}`,
      link: link(t.id),
    });
    return null;
  },

  /** An admin of either team (or a super admin) extends or shortens the deadline, with a reason in the thread. */
  "tickets.setDeadline": async (ctx: Ctx, a: { id: string; deadline: number; reason: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (!isAdminOf(me, t.to_team, t.from_team)) throw new UserError("Only an admin of either team changes the deadline.");
    if (t.status !== "open") throw new UserError("Only an open ticket's deadline can change.");
    if (typeof a.deadline !== "number" || !Number.isFinite(a.deadline) || a.deadline < Date.now() - 60_000) throw new UserError("Choose a deadline in the future.");
    const why = str(a.reason).trim();
    if (!why) throw new UserError("Say why the deadline changes.");
    await run(ctx.env, "UPDATE tickets SET deadline = ?, overdue_notified_at = NULL, last_activity_at = ? WHERE id = ?", a.deadline, Date.now(), t.id);
    await addMessage(ctx.env, t.id, me.id, sideOf(t, teams, me) ?? "handler", "deadline", `Deadline ${fmtIst(t.deadline)} → ${fmtIst(a.deadline)}: ${why}`);
    await audit(ctx.env, { actor: me, action: "ticket.deadline", ticketId: t.id, target: ticketName(t), old: fmtIst(t.deadline), new: fmtIst(a.deadline), note: why });
    const to = [...(await raiserSide(ctx.env, t)), ...(t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team))];
    await notify(ctx.env, to.filter((p) => p !== me.id), { kind: "ticket.deadline", title: `${ticketName(t)}: deadline now ${fmtIst(a.deadline)}`, link: link(t.id) });
    return null;
  },

  /** L4: the answering team marks that a bank or vendor must act (or clears it). The clock keeps running. */
  "tickets.external": async (ctx: Ctx, a: { id: string; party?: string; note?: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t) throw new UserError("Ticket not found.");
    if (sideOf(t, teams, me) !== "handler") throw new UserError(`Only ${TEAM_LABEL[t.to_team]} marks this.`);
    if (t.status !== "open") throw new UserError("This ticket isn't open.");
    const party = str(a.party).trim().slice(0, 80);
    const note = str(a.note).trim();
    if (party === (t.external_wait ?? "")) return null;
    await run(ctx.env, "UPDATE tickets SET external_wait = ?, external_wait_at = ?, last_activity_at = ? WHERE id = ?", party || null, party ? Date.now() : null, Date.now(), t.id);
    await addMessage(ctx.env, t.id, me.id, "handler", "external", party ? `L4: waiting on ${party}.${note ? ` ${note}` : ""}` : `No longer waiting on ${t.external_wait}.${note ? ` ${note}` : ""}`);
    await handlerActed(ctx.env, t, true);
    return null;
  },

  /** The raiser closes with the 0–5 ratings: usually confirming a resolved ticket, or withdrawing an open one. */
  "tickets.close": async (ctx: Ctx, { id, tat, quality, comment }: { id: string; tat: number; quality: number; comment?: string }) => {
    const { me } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    if (t.raised_by !== me.id && !me.super_admin) throw new UserError("Only the person who raised this ticket can close it.");
    if (t.status === "closed") throw new UserError("This ticket is already closed.");
    for (const s of [tat, quality]) {
      if (!Number.isInteger(s) || s < 0 || s > 5) throw new UserError("Ratings are whole numbers from 0 to 5.");
    }
    const now = Date.now();
    const note = str(comment).trim() || null;
    await run(
      ctx.env,
      `UPDATE tickets SET status = 'closed', closed_at = ?, last_activity_at = ?, rating_tat = ?, rating_quality = ?, rating_comment = ?
       WHERE id = ?`,
      now,
      now,
      tat,
      quality,
      note,
      t.id,
    );
    await addMessage(
      ctx.env,
      t.id,
      me.id,
      "raiser",
      "closed",
      `${t.status === "resolved" ? "Confirmed resolved and closed" : "Closed"}. TAT ${tat}/5, quality of resolution ${quality}/5.${note ? ` "${note}"` : ""}`,
    );
    await audit(ctx.env, { actor: me, action: "ticket.close", ticketId: t.id, target: ticketName(t), old: t.status === "resolved" ? "Resolved" : "Open", new: "Closed", note: `TAT ${tat}/5, quality ${quality}/5` });
    await noticeLowRating(ctx.env, t, tat, quality, me.name);
    const to = t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team);
    await notify(ctx.env, to.filter((p) => p !== me.id), {
      kind: "ticket.closed",
      title: `${ticketName(t)} closed by ${me.name}: TAT ${tat}/5, quality ${quality}/5`,
      link: link(t.id),
    });
    if (tat <= 2 || quality <= 2) {
      await notify(ctx.env, (await leadershipAdmins(ctx.env, t.to_team)).filter((p) => p !== me.id), {
        kind: "ticket.low_rating",
        title: `Low rating on ${ticketName(t)} (${TEAM_LABEL[t.to_team]}): TAT ${tat}/5, quality ${quality}/5`,
        link: link(t.id),
      });
    }
    return null;
  },

  /** Anyone on the handling team picks a ticket up, or gives it to a teammate (admins reassign). No personId = unassign. */
  "tickets.assign": async (ctx: Ctx, { id, personId }: { id: string; personId?: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    if (sideOf(t, teams, me) !== "handler") throw new UserError(`Only ${TEAM_LABEL[t.to_team]} assigns this ticket.`);
    if (t.status === "closed") throw new UserError("This ticket is closed.");
    const target = personId || null;
    const selfAsSuperAdmin = target === me.id && !!me.super_admin;
    if (target && !selfAsSuperAdmin && !(await teamMembers(ctx.env, t.to_team)).includes(target)) {
      throw new UserError(`Assign it to someone in ${TEAM_LABEL[t.to_team]}.`);
    }
    if (target === t.assignee_id) return null;
    const who = target ? await one<Person>(ctx.env, "SELECT * FROM people WHERE id = ?", target) : null;
    const was = t.assignee_id ? await one<{ name: string }>(ctx.env, "SELECT name FROM people WHERE id = ?", t.assignee_id) : null;
    await run(ctx.env, "UPDATE tickets SET assignee_id = ?, last_activity_at = ? WHERE id = ?", target, Date.now(), t.id);
    await audit(ctx.env, { actor: me, action: "ticket.assign", ticketId: t.id, target: ticketName(t), old: was?.name ?? "Unassigned", new: who?.name ?? "Unassigned" });
    if (who) await handlerActed(ctx.env, t, false);
    await addMessage(
      ctx.env,
      t.id,
      me.id,
      "handler",
      "assigned",
      !who ? "Unassigned." : who.id === me.id ? "Picked this up." : `Assigned to ${who.name}.`,
    );
    if (who && who.id !== me.id) {
      await notify(ctx.env, [who.id], {
        kind: "ticket.assigned",
        title: `${ticketName(t)} assigned to you by ${me.name}: ${t.subject}`,
        link: link(t.id),
      });
    }
    return null;
  },

  /** Either team on the ticket moves it up one level by hand, with a reason: L2 (team admin), then L3 (Leadership). */
  "tickets.escalate": async (ctx: Ctx, { id, reason }: { id: string; reason: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    const side = sideOf(t, teams, me);
    if (!side) throw new UserError("Only the two teams on this ticket can escalate it.");
    if (t.status !== "open") throw new UserError("Only an open ticket can be escalated.");
    if (t.esc_level >= 3) throw new UserError("This ticket is already with Leadership (L3).");
    const why = str(reason).trim();
    if (!why) throw new UserError("Say why you are escalating.");
    await raiseLevel(ctx.env, t, t.esc_level + 1, { by: me, why, side });
    return null;
  },

  /** The signed-in person's notifications, newest first (last in, first out). */
  /** A staff-only note: anyone who can read the ticket may add one; both teams on it are told. DSAs and VHs never see notes. */
  "tickets.note": async (ctx: Ctx, a: { id: string; body: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, a.id);
    if (!t || !canView(t, me, teams) || t.status === "deleted") throw new UserError("Ticket not found.");
    const body = str(a.body).trim().slice(0, 4000);
    if (!body) throw new UserError("Write the note first.");
    await addMessage(ctx.env, t.id, me.id, sideOf(t, teams, me) ?? "handler", "note", body);
    const told = new Set<string>();
    for (const team of [t.from_team, t.to_team]) if (team !== "dsa") for (const pid of await teamMembers(ctx.env, team)) told.add(pid);
    if (t.from_team !== "dsa") told.add(t.raised_by);
    if (t.assignee_id) told.add(t.assignee_id);
    told.delete(me.id);
    await notify(ctx.env, [...told], { kind: "ticket.note", title: `${ticketName(t)}: staff note from ${me.name}`, link: link(t.id) });
    return true;
  },

  /** Super admins: delete a test or duplicate ticket, with a reason. It is kept (status 'deleted') for the record and the sheet. */
  "tickets.delete": async (ctx: Ctx, a: { id: string; reason: string }) => {
    const { me } = await requireTicketUser(ctx);
    if (!me.super_admin) throw new UserError("Only super admins can delete tickets.");
    const t = await getTicket(ctx.env, a.id);
    if (!t || t.status === "deleted") throw new UserError("Ticket not found.");
    const reason = str(a.reason).trim().slice(0, 500);
    if (!reason) throw new UserError("Say why it is being deleted.");
    const now = Date.now();
    await run(
      ctx.env,
      "UPDATE tickets SET status = 'deleted', deleted_at = ?, deleted_by = ?, delete_reason = ?, last_activity_at = ? WHERE id = ?",
      now, me.id, reason, now, t.id,
    );
    await addMessage(ctx.env, t.id, me.id, "handler", "deleted", `Deleted: ${reason}`);
    await audit(ctx.env, { actor: me, action: "ticket.delete", ticketId: t.id, target: ticketName(t), old: t.status, new: "deleted", note: reason });
    const told = [t.from_team !== "dsa" ? t.raised_by : null, t.assignee_id].filter((x): x is string => !!x && x !== me.id);
    await notify(ctx.env, told, { kind: "ticket.deleted", title: `${ticketName(t)} was deleted by ${me.name}: ${reason}`, link: "#tickets" });
    return true;
  },

  /** Super admins: merge a duplicate into another open ticket. The duplicate closes and points to the one that stays. */
  "tickets.merge": async (ctx: Ctx, a: { id: string; into: string; reason: string }) => {
    const { me } = await requireTicketUser(ctx);
    if (!me.super_admin) throw new UserError("Only super admins can merge tickets.");
    const t = await getTicket(ctx.env, a.id);
    const live = (x: TicketRow | null): x is TicketRow => !!x && (x.status === "open" || x.status === "resolved");
    if (!live(t)) throw new UserError("Only an open ticket can be merged.");
    const q = str(a.into).trim().toUpperCase().replace(/\s+/g, "");
    const m = /^(NBLT|DSAT)?0*(\d+)$/.exec(q);
    if (!m) throw new UserError("Give the ticket to merge into, e.g. NBLT000012.");
    const dsat = m[1] === "DSAT" || (!m[1] && t.number < 0);
    const target = await one<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE number = ?", (dsat ? -1 : 1) * Number(m[2]));
    if (!live(target)) throw new UserError(`${q} isn't an open ticket.`);
    if (target.id === t.id) throw new UserError("A ticket can't be merged into itself.");
    if (Math.sign(target.number) !== Math.sign(t.number)) throw new UserError("Merge NBLT tickets into NBLT tickets, and DSAT into DSAT.");
    if (t.number < 0 && (t.dsa_code ?? "") !== (target.dsa_code ?? "")) throw new UserError("DSA queries merge only into another query from the same DSA.");
    const reason = str(a.reason).trim().slice(0, 500);
    if (!reason) throw new UserError("Say why they are the same.");
    const now = Date.now();
    await run(ctx.env, "UPDATE tickets SET status = 'closed', closed_at = ?, merged_into = ?, last_activity_at = ? WHERE id = ?", now, target.id, now, t.id);
    // 'closed' is shown to the DSA too; the note on the ticket that stays is staff-only.
    await addMessage(ctx.env, t.id, me.id, "handler", "closed", `Merged into ${ticketName(target)}, which is about the same ${t.number < 0 ? "query" : "case"}. Updates continue there.`);
    await addMessage(ctx.env, target.id, me.id, "handler", "linked", `${ticketName(t)} (${t.subject}) was merged into this ticket: ${reason}`);
    await audit(ctx.env, { actor: me, action: "ticket.merge", ticketId: t.id, target: ticketName(t), new: `merged into ${ticketName(target)}`, note: reason });
    const told = new Set([t.from_team !== "dsa" ? t.raised_by : null, t.assignee_id, target.assignee_id].filter((x): x is string => !!x));
    told.delete(me.id);
    await notify(ctx.env, [...told], { kind: "ticket.merged", title: `${ticketName(t)} was merged into ${ticketName(target)} by ${me.name}`, link: link(target.id) });
    return { into: target.id };
  },

  "notifications.mine": async (ctx: Ctx, { limit }: { limit?: number }) => {
    const me = await currentPerson(ctx);
    if (!me) throw new UserError("You do not have access to NB 360.");
    const n = Math.min(Math.max(Math.floor(limit ?? 20), 1), 50);
    const unread = await one<{ n: number }>(ctx.env, "SELECT COUNT(*) AS n FROM notifications WHERE person_id = ? AND read_at IS NULL", me.id);
    const items = await all<{ id: string; created_at: number; kind: string | null; title: string; link: string; read_at: number | null }>(
      ctx.env,
      "SELECT * FROM notifications WHERE person_id = ? ORDER BY created_at DESC LIMIT ?",
      me.id,
      n,
    );
    return {
      unread: unread?.n ?? 0,
      items: items.map((r) => ({ _id: r.id, at: r.created_at, kind: r.kind, title: r.title, link: r.link, read: r.read_at !== null })),
    };
  },

  "notifications.markRead": async (ctx: Ctx, { id }: { id?: string }) => {
    const me = await currentPerson(ctx);
    if (!me) throw new UserError("You do not have access to NB 360.");
    if (id) await run(ctx.env, "UPDATE notifications SET read_at = ? WHERE id = ? AND person_id = ? AND read_at IS NULL", Date.now(), id, me.id);
    else await run(ctx.env, "UPDATE notifications SET read_at = ? WHERE person_id = ? AND read_at IS NULL", Date.now(), me.id);
    return null;
  },
};

// ---------- People (super admin) ----------

export const INVITE_DAYS = 15;

/** The Audit log is for its one named reader (people.audit_viewer), and not while viewing as someone else. */
export async function requireAuditViewer(ctx: Ctx) {
  const me = await currentPerson(ctx);
  if (!me?.audit_viewer || ctx.viewAs) throw new UserError("The Audit log is only open to its named reader.");
  return me;
}

export async function requireSuperAdmin(ctx: Ctx) {
  const me = await currentPerson(ctx);
  if (!me?.super_admin) throw new UserError("Only a super admin can do this.");
  return me;
}

/** One Clerk invitation email per person, valid for 15 days. Clerk refuses a second one for the same email. */
export async function sendInvite(env: Env, email: string) {
  if (!env.CLERK_SECRET_KEY) throw new UserError("Invitations aren't set up yet: the Clerk secret key is missing on the Worker.");
  const res = await fetch("https://api.clerk.com/v1/invitations", {
    method: "POST",
    headers: { authorization: `Bearer ${env.CLERK_SECRET_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      email_address: email,
      expires_in_days: INVITE_DAYS,
      notify: true,
      redirect_url: `${env.APP_URL ?? ""}/sign-up`,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; errors?: { code?: string; long_message?: string; message?: string }[] };
  if (!res.ok) {
    const e = body.errors?.[0];
    if (e?.code === "duplicate_record") throw new UserError(`${email} already has an account or an invitation, so no new invite was sent.`);
    throw new UserError(`Clerk didn't send the invite: ${e?.long_message ?? e?.message ?? res.status}`);
  }
  return body.id ?? null;
}

export const peopleHandlers = {
  /** Super admin: a fresh Clerk invite for someone whose first one expired (or never went out). */
  /** Starts viewing NB 360 as someone (read-only). Each start is kept in the audit log. */
  "admin.viewAs": async (ctx: Ctx, a: { id: string }) => {
    const { real, target } = await viewAsTarget(ctx.env, ctx.email ?? "", str(a?.id));
    await audit(ctx.env, { actor: real, action: "view_as", target: target.email, note: `Viewed NB 360 as ${target.name} (read-only)` });
    return { id: target.id, name: target.name };
  },

  "people.reinvite": async (ctx: Ctx, a: { id: string }) => {
    const me = await requireSuperAdmin(ctx);
    const p = await one<Person & { clerk_invitation_id: string | null }>(ctx.env, "SELECT * FROM people WHERE id = ?", str(a.id));
    if (!p || !p.active) throw new UserError("This person doesn't have access. Add them to the NB360 sheet first.");
    if (p.joined_at) throw new UserError(`${p.name} has already joined.`);
    const now = Date.now();
    if (p.invite_expires_at && p.invite_expires_at > now) throw new UserError(`${p.name}'s invite is still valid until ${new Date(p.invite_expires_at).toDateString()}.`);
    if (!ctx.env.CLERK_SECRET_KEY) throw new UserError("Invitations aren't set up: the Clerk secret key is missing on the Worker.");
    // Clear the old invitation in Clerk if it is somehow still pending; an expired one can't be revoked.
    if (p.clerk_invitation_id) {
      await fetch(`https://api.clerk.com/v1/invitations/${encodeURIComponent(p.clerk_invitation_id)}/revoke`, {
        method: "POST",
        headers: { authorization: `Bearer ${ctx.env.CLERK_SECRET_KEY}` },
      }).catch(() => null);
    }
    const invitationId = await sendInvite(ctx.env, p.email);
    await audit(ctx.env, { actor: me, action: "invite.send", target: `${p.name} <${p.email}>`, note: "New invite after the first one expired" });
    await run(
      ctx.env,
      "UPDATE people SET invited_at = ?, invite_expires_at = ?, clerk_invitation_id = ? WHERE id = ?",
      now,
      now + INVITE_DAYS * 86_400_000,
      invitationId,
      p.id,
    );
    return { expiresAt: now + INVITE_DAYS * 86_400_000 };
  },

  /** Read-only: who has access comes from the NB360 sheet (see directory.ts). */
  "people.list": async (ctx: Ctx, _a: Record<string, never>) => {
    await requireSuperAdmin(ctx);
    const rows = await all<Person>(ctx.env, "SELECT * FROM people WHERE id != 'p_dsa' ORDER BY active DESC, super_admin DESC, name");
    const now = Date.now();
    return rows.map((p) => ({
      _id: p.id,
      name: p.name,
      email: p.email,
      role: p.role,
      roleLabel: ROLE_LABEL[p.role] ?? p.role,
      adminOf: (JSON.parse(p.admin_of || "[]") as string[]).map((r) => ROLE_LABEL[r] ?? r),
      active: !!p.active,
      superAdmin: !!p.super_admin,
      readsAll: canSeeAll(p),
      locations: locationsOf(p),
      syncedAt: p.directory_synced_at,
      status: p.joined_at
        ? ("joined" as const)
        : p.invite_expires_at && p.invite_expires_at > now
          ? ("invited" as const)
          : p.invited_at
            ? ("expired" as const)
            : ("not_invited" as const),
      invitedAt: p.invited_at,
      inviteExpiresAt: p.invite_expires_at,
      joinedAt: p.joined_at,
    }));
  },

};

// ---------- Profile (everyone, about themselves) ----------

const ROLE_LABEL: Record<string, string> = {
  crm: "CRM",
  payouts: "Payouts",
  banking_alliance: "Banking Alliance",
  collections: "Collections",
  branding: "Branding",
  program_management: "Program Management",
  bfa: "BFA",
  city_ops: "City Ops",
  leadership: "Leadership",
  staff: "Staff",
  operations: "Operations",
};

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export const profileHandlers = {
  /** The signed-in person's profile window: basics, ticket stats and recent tickets. */
  "profile.get": async (ctx: Ctx, _a: Record<string, never>) => {
    const me = await currentPerson(ctx);
    if (!me) throw new UserError("You do not have access to NB 360.");
    const raised = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE raised_by = ? AND status <> 'deleted'", me.id);
    const handled = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE assignee_id = ? AND status <> 'deleted'", me.id);
    const rated = handled.filter((t) => t.status === "closed" && t.rating_tat !== null);
    const recentRows = [...new Map([...raised, ...handled].map((t) => [t.id, t])).values()]
      .sort((a, b) => b.last_activity_at - a.last_activity_at)
      .slice(0, 10);
    const recent = (await summaries(ctx.env, recentRows)).map((s) => ({
      ...s,
      mine: (recentRows.find((r) => r.id === s._id)!.raised_by === me.id ? "raised" : "handled") as "raised" | "handled",
    }));
    return {
      person: {
        _id: me.id,
        name: me.name,
        email: me.email,
        role: me.role,
        roleLabel: me.super_admin ? "Super admin" : (ROLE_LABEL[me.role] ?? me.role),
        imageUrl: me.image_url,
        joinedAt: me.joined_at ?? me.created_at,
      },
      stats: {
        raised: raised.length,
        raisedOpen: raised.filter((t) => t.status === "open").length,
        handled: handled.length,
        handledOpen: handled.filter((t) => t.status === "open").length,
        ratedCount: rated.length,
        avgTat: avg(rated.map((t) => t.rating_tat!)),
        avgQuality: avg(rated.map((t) => t.rating_quality ?? 0)),
      },
      recent,
    };
  },

  /** Change your own name or photo. Email and team are set by the super admin. */
  "profile.update": async (ctx: Ctx, a: { name?: string; imageUrl?: string | null }) => {
    const me = await currentPerson(ctx);
    if (!me) throw new UserError("You do not have access to NB 360.");
    if (a.name !== undefined) {
      const name = str(a.name).trim().replace(/\s+/g, " ");
      if (!name) throw new UserError("Add your name.");
      if (name.length > 80) throw new UserError("That name is too long.");
      await run(ctx.env, "UPDATE people SET name = ? WHERE id = ?", name, me.id);
    }
    if (a.imageUrl !== undefined) {
      // Only photos stored by Clerk (uploaded from the profile window).
      const url = a.imageUrl === null ? null : str(a.imageUrl);
      if (url !== null && !/^https:\/\/img\.clerk\.com\//.test(url)) throw new UserError("Upload the photo from the profile window.");
      await run(ctx.env, "UPDATE people SET image_url = ? WHERE id = ?", url, me.id);
    }
    return null;
  },
};

export type Handlers = typeof handlers & typeof peopleHandlers & typeof profileHandlers & typeof import("./settings").settingsHandlers & typeof import("./routing").routingHandlers & typeof import("./reports").reportHandlers & typeof import("./registers").registerHandlers & typeof import("./banks").bankHandlers & typeof import("./catalog").catalogHandlers & typeof import("./branding").brandingHandlers & typeof import("./finance").financeHandlers;

/** Hourly: open tickets go to L2 one working day past their deadline, and to L3 three working days past. Once per level. */
export async function escalateOverdue(env: Env) {
  const now = Date.now();
  const st = await loadSettings(env);
  const pending = await all<TicketRow>(env, "SELECT * FROM tickets WHERE status = 'open' AND deadline < ? AND esc_level < 3 AND to_team <> 'dsa'", now);
  let n = 0;
  for (const t of pending) {
    const at = levelDues(calendarFor(st, t.to_team), t.deadline);
    const level = now >= at.l3 ? 3 : now >= at.l2 ? 2 : t.esc_level;
    if (level > t.esc_level) {
      await raiseLevel(env, t, level, {});
      n++;
    }
  }
  return n;
}

/** Hourly: tell the answering team's admins once when a ticket misses its acknowledge target. */
export async function noticeLateAck(env: Env) {
  const due = await all<TicketRow>(
    env,
    "SELECT * FROM tickets WHERE status = 'open' AND acknowledged_at IS NULL AND ack_due < ? AND ack_late_notified_at IS NULL AND to_team <> 'dsa'",
    Date.now(),
  );
  for (const t of due) {
    await notify(env, await teamAdmins(env, t.to_team), {
      kind: "ticket.ack_late",
      title: `${t.priority} ${ticketName(t)} to ${TEAM_LABEL[t.to_team]} hasn't been acknowledged (target ${fmtIst(t.ack_due!)}): ${t.subject}`,
      link: link(t.id),
    });
    await run(env, "UPDATE tickets SET ack_late_notified_at = ? WHERE id = ?", Date.now(), t.id);
  }
  return due.length;
}

/** Hourly: tell the person on it (or the answering team) once when a ticket passes its deadline (L1). */
export async function noticeOverdue(env: Env) {
  const due = await all<TicketRow>(
    env,
    "SELECT * FROM tickets WHERE status = 'open' AND deadline < ? AND overdue_notified_at IS NULL AND to_team <> 'dsa'",
    Date.now(),
  );
  const st = due.length ? await loadSettings(env) : null;
  for (const t of due) {
    const l2 = levelDues(calendarFor(st!, t.to_team), t.deadline).l2;
    await notify(env, t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team), {
      kind: "ticket.overdue",
      title: `${ticketName(t)} is past its deadline (${TEAM_LABEL[t.from_team]} → ${TEAM_LABEL[t.to_team]}). If still open on ${fmtIst(l2)}, it goes to the team admin: ${t.subject}`,
      link: link(t.id),
    });
    await run(env, "UPDATE tickets SET overdue_notified_at = ? WHERE id = ?", Date.now(), t.id);
  }
  return due.length;
}

/** May this signed-in staff email open this ticket's files? Same rule as opening the ticket. */
export async function staffMayView(env: Env, email: string, ticketId: string) {
  const me = await currentPerson({ env, email });
  if (!me) return false;
  const t = await getTicket(env, ticketId);
  return !!t && canView(t, me, myTeams(me));
}
