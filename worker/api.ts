/**
 * NB 360's API: the query tickets between CRM, Payouts, Banking Alliance and Collections, and the
 * top notifications. Each function is called as POST /api/<name> with its arguments as JSON.
 * The rules are the ones decided on 15 Dec 2026 (see src/nb360/ticketRules.ts).
 */
import {
  ESCALATE_AFTER_MS,
  ESCALATION_EMAILS,
  PARTNER_CRM_LABEL,
  ROUTES,
  TEAM_LABEL,
  type TicketTeam,
  categoriesFor,
  categoryLabel,
  teamsOfRole,
  ticketNo,
  ticketName,
  DSA_DEADLINE_MS,
  passOnTargets,
} from "../src/nb360/ticketRules";
// Imported as a module (not the ambient globals), so the browser code can import this file's types.
import type { D1Database } from "@cloudflare/workers-types/index.ts";

export type Env = {
  DB: D1Database;
  /** Per-visitor limit on the public DSA endpoints. */
  DSA_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
  /** The Clerk app's issuer, e.g. https://evolved-snail-2041.clerk.accounts.dev */
  CLERK_ISSUER?: string;
  /** Secret (wrangler secret / dashboard): the Clerk app's secret key, used only to send invitations. */
  CLERK_SECRET_KEY?: string;
  /** Where an invitation lands: this site's sign-up page. */
  APP_URL?: string;
  /** Local development only (.dev.vars): act as this email without Access. */
  DEV_EMAIL?: string;
  /** Shared with the NB360 sheet's Apps Script, which posts the directory to /directory/sync. */
  DIRECTORY_SECRET?: string;
  /** Comma-separated; overrides ESCALATION_EMAILS. */
  TICKET_ESCALATION_EMAILS?: string;
};

/** A refusal the person should see, sent as HTTP 400 with its message. */
export class UserError extends Error {}

type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: number;
  super_admin: number;
  created_at: number;
  invited_at: number | null;
  invite_expires_at: number | null;
  joined_at: number | null;
  image_url: string | null;
  /** JSON list of verticals this person administers (from the NB360 sheet). */
  admin_of: string;
  directory_synced_at: number | null;
};
type Ctx = { env: Env; email: string | null };

type TicketRow = {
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
  status: "open" | "closed";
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
};

/** Admins of a vertical (column H of the NB360 sheet) act for that ticket team too. */
const adminTeams = (p: Person): TicketTeam[] => {
  try {
    const list = JSON.parse(p.admin_of || "[]") as string[];
    return [...new Set(list.flatMap((r) => teamsOfRole(r)))];
  } catch {
    return [];
  }
};
const OVERSIGHT_ROLES = new Set(["leadership", "branding", "city_ops", "program_management", "bfa", "staff", "operations"]);
/** Leadership, Branding, City Ops, Program Management and BFA read every ticket; they act only where they have a team (Leadership: their verticals). */
const canSeeAll = (p: Person) => OVERSIGHT_ROLES.has(p.role) || !!p.super_admin;
/** Super admin ("God mode"): acts for every ticket team, sees everything, closes any ticket. */
const ALL_TEAMS: TicketTeam[] = ["crm", "payouts", "banking_alliance", "collections"];
const myTeams = (p: Person): TicketTeam[] =>
  p.super_admin ? ALL_TEAMS : [...new Set([...teamsOfRole(p.role), ...adminTeams(p)])];
const link = (id: string) => `#tickets:${id}`;
const newId = () => crypto.randomUUID();

// ---------- Database helpers ----------

async function all<T>(env: Env, sql: string, ...binds: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
}
async function one<T>(env: Env, sql: string, ...binds: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql).bind(...binds).first<T>();
}
async function run(env: Env, sql: string, ...binds: unknown[]) {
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

async function requireTicketUser(ctx: Ctx) {
  const me = await currentPerson(ctx);
  if (!me) throw new UserError("You do not have access to NB 360.");
  const teams = myTeams(me);
  if (!teams.length && !canSeeAll(me)) throw new UserError("Tickets are for CRM, Payouts, Banking Alliance and Collections.");
  return { me, teams };
}

/**
 * Active people on a ticket team. Collections tickets go to Collections; if nobody is set up as
 * Collections yet, Banking Alliance (its parent function) gets them instead.
 */
async function teamMembers(env: Env, team: TicketTeam): Promise<string[]> {
  const of = async (role: string) =>
    (await all<{ id: string }>(env, "SELECT id FROM people WHERE role = ? AND active = 1", role)).map((r) => r.id);
  const ids = await of(team);
  return ids.length || team !== "collections" ? ids : of("banking_alliance");
}

/** Active admins of any of these ticket teams (Leadership table, column H), super admins excluded. */
async function verticalAdmins(env: Env, teams: TicketTeam[]): Promise<string[]> {
  const rows = await all<Person>(env, "SELECT * FROM people WHERE active = 1 AND super_admin = 0 AND admin_of != '[]'");
  return rows.filter((p) => adminTeams(p).some((t) => teams.includes(t))).map((p) => p.id);
}

/** Raiser and message author of DSA tickets (the public form); never signs in, never notified. */
export const DSA_PERSON = "p_dsa";

/** Top notifications (Wall Kit style): one row per person, shown newest first. */
async function notify(env: Env, personIds: string[], n: { kind: string; title: string; link: string }) {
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

async function addMessage(env: Env, ticketId: string, authorId: string, side: "raiser" | "handler", kind: string, body: string) {
  await run(
    env,
    "INSERT INTO ticket_messages (id, ticket_id, author_id, side, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    newId(),
    ticketId,
    authorId,
    side,
    kind,
    body,
    Date.now(),
  );
}

async function getTicket(env: Env, id: unknown) {
  if (typeof id !== "string") throw new UserError("Ticket not found.");
  return one<TicketRow>(env, "SELECT * FROM tickets WHERE id = ?", id);
}

function sideOf(t: TicketRow, teams: TicketTeam[], me: Person): "raiser" | "handler" | null {
  // A super admin acts for every team, so on a ticket they raised themselves they are the raiser.
  if (me.super_admin && t.raised_by === me.id) return "raiser";
  if (teams.includes(t.to_team)) return "handler";
  if (teams.includes(t.from_team)) return "raiser";
  return null;
}
const canView = (t: TicketRow, me: Person, teams: TicketTeam[]) => sideOf(t, teams, me) !== null || canSeeAll(me);
const detailsOf = (t: TicketRow) => JSON.parse(t.details) as { label: string; value: string }[];

/** A ticket as the list shows it. Names come from one lookup for the whole page. */
async function summaries(env: Env, rows: TicketRow[]) {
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
        `SELECT parent_id, COUNT(*) AS n FROM tickets WHERE status = 'open' AND parent_id IN (${ids.map(() => "?").join(",")}) GROUP BY parent_id`,
        ...ids,
      )
    ).map((r) => [r.parent_id, r.n]),
  );
  const now = Date.now();
  return rows.map((t) => ({
    _id: t.id,
    no: ticketName(t),
    subject: t.subject,
    category: t.category === "other" ? `Other: ${t.other_text ?? ""}` : categoryLabel(t.from_team, t.to_team, t.category),
    fromTeam: t.from_team,
    toTeam: t.to_team,
    raiserName: t.ref ? `${t.dsa_name ?? "DSA"}${t.dsa_firm ? `, ${t.dsa_firm}` : ""} (DSA)` : (people.get(t.raised_by)?.name ?? "?"),
    raiserImage: t.ref ? null : (people.get(t.raised_by)?.image_url ?? null),
    status: t.status,
    waitingOn: t.waiting_on,
    deadline: t.deadline,
    overdue: t.status === "open" && now > t.deadline,
    escalated: !!t.escalated_at,
    escalatedByHand: !!t.escalated_by,
    assigneeId: t.assignee_id,
    assigneeName: t.assignee_id ? (people.get(t.assignee_id)?.name ?? "?") : null,
    assigneeImage: t.assignee_id ? (people.get(t.assignee_id)?.image_url ?? null) : null,
    createdAt: t.created_at,
    lastActivityAt: t.last_activity_at,
    partnerCrmId: detailsOf(t).find((d) => d.label === PARTNER_CRM_LABEL)?.value ?? null,
    openChildren: openKids.get(t.id) ?? 0,
    rating: t.rating_tat === null ? null : { tat: t.rating_tat, quality: t.rating_quality ?? 0, comment: t.rating_comment ?? undefined },
    caseType: t.case_type,
  }));
}

type View = "inbox" | "raised" | "mine" | "all";

/** Every ticket this person's teams are on (either side), or every ticket for the oversight roles. */
async function scope(env: Env, me: Person, teams: TicketTeam[], view: View, status: "open" | "closed" | null) {
  const st = status ? "status = ?" : "1 = 1";
  const stBind = status ? [status] : [];
  const marks = (n: number) => Array(n).fill("?").join(",");
  if (view === "all") {
    if (!canSeeAll(me)) throw new UserError("Only the internal team sees every ticket.");
    return all<TicketRow>(env, `SELECT * FROM tickets WHERE ${st}`, ...stBind);
  }
  if (view === "mine") return all<TicketRow>(env, `SELECT * FROM tickets WHERE assignee_id = ? AND ${st}`, me.id, ...stBind);
  if (!teams.length) return [];
  const col = view === "inbox" ? "to_team" : "from_team";
  return all<TicketRow>(env, `SELECT * FROM tickets WHERE ${col} IN (${marks(teams.length)}) AND ${st}`, ...teams, ...stBind);
}

/** Matches NBLT000012, 12, the subject, or any detail value (LAN ID, retail ID, partner CRM ticket ID…). */
function matches(t: TicketRow, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const dsa = needle.match(/^dsat-?0*(\d+)/);
  if (dsa) return t.number === -Number(dsa[1]);
  const num = needle.replace(/^nblt-?0*/, "");
  if (/^\d+$/.test(num) && Number(num) === t.number) return true;
  if (t.subject.toLowerCase().includes(needle)) return true;
  return detailsOf(t).some((d) => d.value.toLowerCase().includes(needle));
}

/** The raiser, plus their teammates: anyone on the raising team may follow up; only the raiser closes. */
async function raiserSide(env: Env, t: TicketRow) {
  const team = await teamMembers(env, t.from_team);
  return team.includes(t.raised_by) ? team : [t.raised_by, ...team];
}

async function escalationPeople(env: Env) {
  const emails = (env.TICKET_ESCALATION_EMAILS?.split(",") ?? ESCALATION_EMAILS).map((e) => e.trim().toLowerCase()).filter(Boolean);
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

const str = (v: unknown) => (typeof v === "string" ? v : "");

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
      can: { seeAll: canSeeAll(p), superAdmin: !!p.super_admin },
    };
  },

  "tickets.list": async (
    ctx: Ctx,
    a: { view: View; status?: "open" | "closed"; search?: string; sort?: "deadline" | "updated" | "created"; page?: number; pageSize?: number },
  ) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!["inbox", "raised", "mine", "all"].includes(a.view)) throw new UserError("Unknown view.");
    const search = str(a.search).trim();
    // A search looks through open and closed tickets alike: people search by ID to find old ones.
    const rows = (await scope(ctx.env, me, teams, a.view, search ? null : a.status === "closed" ? "closed" : "open")).filter((t) =>
      matches(t, search),
    );
    const now = Date.now();
    const sort = a.sort ?? "deadline";
    rows.sort((x, y) => {
      if (sort === "updated") return y.last_activity_at - x.last_activity_at;
      if (sort === "created") return y.created_at - x.created_at;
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
    return {
      open: unique.length,
      overdue: unique.filter((t) => now > t.deadline).length,
      waitingOnMe: unique.filter(
        (t) => (teams.includes(t.to_team) && t.waiting_on === "handler") || (teams.includes(t.from_team) && t.waiting_on === "raiser"),
      ).length,
      mine: (await scope(ctx.env, me, teams, "mine", "open")).length,
      inbox: unique.filter((t) => teams.includes(t.to_team)).length,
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
    }>(
      ctx.env,
      `SELECT m.*, p.name AS author_name, p.image_url AS author_image FROM ticket_messages m LEFT JOIN people p ON p.id = m.author_id
       WHERE m.ticket_id = ? ORDER BY m.created_at`,
      t.id,
    );
    const raiser = await one<Person>(ctx.env, "SELECT * FROM people WHERE id = ?", t.raised_by);

    // Linked tickets, only those this person may see (CRM never sees Payouts' tickets to Banking Alliance).
    const parent = t.parent_id ? await getTicket(ctx.env, t.parent_id) : null;
    const children = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE parent_id = ? ORDER BY created_at", t.id);
    const visibleLinks = [...(parent ? [parent] : []), ...children].filter((l) => canView(l, me, teams));
    const linked = (await summaries(ctx.env, visibleLinks)).map((s) => ({
      ...s,
      relation: (s._id === parent?.id ? "parent" : "child") as "parent" | "child",
    }));

    const side = sideOf(t, teams, me);
    const assignable =
      side === "handler" && t.status === "open"
        ? await Promise.all(
            [...new Set([...(await teamMembers(ctx.env, t.to_team)), ...(me.super_admin ? [me.id] : [])])].map(async (pid) => ({
              _id: pid,
              name: (await one<{ name: string }>(ctx.env, "SELECT name FROM people WHERE id = ?", pid))?.name ?? "?",
            })),
          )
        : [];
    const [summary] = await summaries(ctx.env, [t]);
    return {
      ticket: {
        ...summary,
        description: t.description,
        details: detailsOf(t),
        otherText: t.other_text,
        raisedBy: t.raised_by,
        raiserEmail: t.ref ? [t.dsa_mobile, t.dsa_email].filter(Boolean).join(" · ") : (raiser?.email ?? ""),
        createdAt: t.created_at,
        closedAt: t.closed_at,
        escalationReason: t.escalation_reason,
      },
      messages: messages.map((m) => ({
        _id: m.id,
        _creationTime: m.created_at,
        authorId: m.author_id,
        side: m.side as "raiser" | "handler",
        kind: m.kind as "message" | "closed" | "passed_on" | "assigned" | "escalated",
        body: m.body,
        authorName: m.author_name ?? "?",
        authorImage: m.author_image,
      })),
      linked,
      me: {
        side,
        canReply: t.status === "open" && side !== null,
        canClose: t.status === "open" && (t.raised_by === me.id || !!me.super_admin),
        canPassOn: t.status === "open" && side === "handler" && passOnTargets(t.from_team, t.to_team).length > 0,
        passOnTo: passOnTargets(t.from_team, t.to_team).map((x) => TEAM_LABEL[x]),
        canAssign: assignable.length > 0,
        canEscalate: t.status === "open" && side !== null && !t.escalated_at,
        id: me.id,
      },
      assignable,
    };
  },

  /** What the "Raise a ticket" form offers this person. */
  "tickets.options": async (ctx: Ctx, _a: Record<string, never>) => {
    const { teams } = await requireTicketUser(ctx);
    return teams.map((from) => ({
      from,
      label: TEAM_LABEL[from],
      to: ROUTES[from].map((to) => ({ to, label: TEAM_LABEL[to], categories: categoriesFor(from, to) })),
    }));
  },

  "tickets.create": async (
    ctx: Ctx,
    a: {
      fromTeam: TicketTeam;
      toTeam: TicketTeam;
      category: string;
      otherText?: string;
      caseType?: "mis" | "spot";
      subject: string;
      description: string;
      details: { label: string; value: string }[];
      deadline: number;
      parentId?: string;
    },
  ) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!teams.includes(a.fromTeam)) throw new UserError(`You can't raise tickets for ${TEAM_LABEL[a.fromTeam] ?? "that team"}.`);
    if (!ROUTES[a.fromTeam].includes(a.toTeam)) {
      throw new UserError(`${TEAM_LABEL[a.fromTeam]} raises tickets to ${ROUTES[a.fromTeam].map((t) => TEAM_LABEL[t]).join(" or ")} only.`);
    }
    if (!categoriesFor(a.fromTeam, a.toTeam).some((c) => c.key === a.category)) throw new UserError("Choose a query type.");
    const otherText = str(a.otherText).trim();
    if (a.category === "other" && !otherText) throw new UserError('Describe the issue for "Other".');
    const subject = str(a.subject).trim();
    if (!subject) throw new UserError("Add a subject.");
    const details = (Array.isArray(a.details) ? a.details : [])
      .map((d) => ({ label: str(d?.label).trim(), value: str(d?.value).trim() }))
      .filter((d) => d.label && d.value);
    if (typeof a.deadline !== "number" || !Number.isFinite(a.deadline)) throw new UserError("Set a deadline.");
    if (a.deadline < Date.now() - 60_000) throw new UserError("The deadline can't be in the past.");
    const caseType = a.caseType === "mis" || a.caseType === "spot" ? a.caseType : null;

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

    const now = Date.now();
    const id = newId();
    // The number is taken in the same statement as the insert, so two tickets never share one.
    const row = await one<{ number: number }>(
      ctx.env,
      `INSERT INTO tickets (id, number, raised_by, from_team, to_team, category, other_text, case_type, subject, description,
         details, deadline, status, waiting_on, parent_id, created_at, last_activity_at)
       VALUES (?, (SELECT MAX(COALESCE(MAX(number), 0), 0) + 1 FROM tickets), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'handler', ?, ?, ?)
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
    );
    const number = row!.number;

    if (parent) {
      await addMessage(ctx.env, parent.id, me.id, "handler", "passed_on", `Passed on to ${TEAM_LABEL[a.toTeam]}.`);
      await run(ctx.env, "UPDATE tickets SET last_activity_at = ? WHERE id = ?", now, parent.id);
    }

    await notify(ctx.env, await teamMembers(ctx.env, a.toTeam), {
      kind: "ticket.new",
      title: `${ticketNo(number)} from ${TEAM_LABEL[a.fromTeam]}: ${subject}`,
      link: link(id),
    });
    return id;
  },

  "tickets.reply": async (ctx: Ctx, { id, body }: { id: string; body: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    const side = sideOf(t, teams, me);
    if (!side) throw new UserError("Only the two teams on this ticket can reply.");
    if (t.status !== "open") throw new UserError("This ticket is closed. Raise a new one.");
    const text = str(body).trim();
    if (!text) throw new UserError("Write a reply.");
    await addMessage(ctx.env, t.id, me.id, side, "message", text);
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

  "tickets.close": async (ctx: Ctx, { id, tat, quality, comment }: { id: string; tat: number; quality: number; comment?: string }) => {
    const { me } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    if (t.raised_by !== me.id && !me.super_admin) throw new UserError("Only the person who raised this ticket can close it.");
    if (t.status !== "open") throw new UserError("This ticket is already closed.");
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
    await addMessage(ctx.env, t.id, me.id, "raiser", "closed", `Closed. TAT ${tat}/5, quality of resolution ${quality}/5.${note ? ` "${note}"` : ""}`);
    const to = t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team);
    await notify(ctx.env, to.filter((p) => p !== me.id), {
      kind: "ticket.closed",
      title: `${ticketName(t)} closed by ${me.name}: TAT ${tat}/5, quality ${quality}/5`,
      link: link(t.id),
    });
    return null;
  },

  /** Anyone on the handling team picks a ticket up, or gives it to a teammate. No personId = unassign. */
  "tickets.assign": async (ctx: Ctx, { id, personId }: { id: string; personId?: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    if (sideOf(t, teams, me) !== "handler") throw new UserError(`Only ${TEAM_LABEL[t.to_team]} assigns this ticket.`);
    if (t.status !== "open") throw new UserError("This ticket is closed.");
    const target = personId || null;
    const selfAsSuperAdmin = target === me.id && !!me.super_admin;
    if (target && !selfAsSuperAdmin && !(await teamMembers(ctx.env, t.to_team)).includes(target)) {
      throw new UserError(`Assign it to someone in ${TEAM_LABEL[t.to_team]}.`);
    }
    if (target === t.assignee_id) return null;
    const who = target ? await one<Person>(ctx.env, "SELECT * FROM people WHERE id = ?", target) : null;
    await run(ctx.env, "UPDATE tickets SET assignee_id = ?, last_activity_at = ? WHERE id = ?", target, Date.now(), t.id);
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

  /** Either team on the ticket escalates it by hand, with a reason, before the 3-day job would. Once per ticket. */
  "tickets.escalate": async (ctx: Ctx, { id, reason }: { id: string; reason: string }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await getTicket(ctx.env, id);
    if (!t) throw new UserError("Ticket not found.");
    const side = sideOf(t, teams, me);
    if (!side) throw new UserError("Only the two teams on this ticket can escalate it.");
    if (t.status !== "open") throw new UserError("This ticket is closed.");
    if (t.escalated_at) throw new UserError("This ticket has already been escalated.");
    const why = str(reason).trim();
    if (!why) throw new UserError("Say why you are escalating.");
    const now = Date.now();
    await run(
      ctx.env,
      "UPDATE tickets SET escalated_at = ?, escalated_by = ?, escalation_reason = ?, last_activity_at = ? WHERE id = ?",
      now,
      me.id,
      why,
      now,
      t.id,
    );
    await addMessage(ctx.env, t.id, me.id, side, "escalated", `Escalated: ${why}`);
    const others = [
      ...(t.assignee_id ? [t.assignee_id] : await teamMembers(ctx.env, t.to_team)),
      ...(side === "handler" ? await teamMembers(ctx.env, t.from_team) : []),
    ];
    await notify(
      ctx.env,
      [...(await escalationPeople(ctx.env)), ...(await verticalAdmins(ctx.env, [t.from_team, t.to_team])), ...others].filter(
        (p) => p !== me.id,
      ),
      {
        kind: "ticket.escalated",
        title: `${ticketName(t)} escalated by ${me.name} (${TEAM_LABEL[t.from_team]} → ${TEAM_LABEL[t.to_team]}): ${why}`,
        link: link(t.id),
      },
    );
    return null;
  },

  /** The signed-in person's notifications, newest first (last in, first out). */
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

async function requireSuperAdmin(ctx: Ctx) {
  const me = await currentPerson(ctx);
  if (!me?.super_admin) throw new UserError("Only the super admin manages people.");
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
  "people.reinvite": async (ctx: Ctx, a: { id: string }) => {
    await requireSuperAdmin(ctx);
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
    const raised = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE raised_by = ?", me.id);
    const handled = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE assignee_id = ?", me.id);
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

export type Handlers = typeof handlers & typeof peopleHandlers & typeof profileHandlers;

/** Hourly: open tickets 3 days past their deadline notify the escalation people, once per ticket. */
export async function escalateOverdue(env: Env) {
  const cutoff = Date.now() - ESCALATE_AFTER_MS;
  const pending = await all<TicketRow>(
    env,
    "SELECT * FROM tickets WHERE status = 'open' AND deadline < ? AND escalated_at IS NULL",
    cutoff,
  );
  if (!pending.length) return 0;
  const to = await escalationPeople(env);
  for (const t of pending) {
    const days = Math.floor((Date.now() - t.deadline) / 86_400_000);
    await notify(env, [...to, ...(await verticalAdmins(env, [t.from_team, t.to_team]))], {
      kind: "ticket.escalated",
      title: `${ticketName(t)} is ${days} days past its deadline (${TEAM_LABEL[t.from_team]} → ${TEAM_LABEL[t.to_team]}): ${t.subject}`,
      link: link(t.id),
    });
    await run(env, "UPDATE tickets SET escalated_at = ? WHERE id = ?", Date.now(), t.id);
  }
  return pending.length;
}

/** Hourly: tell each ticket's vertical admins once when it passes its deadline. */
export async function noticeOverdue(env: Env) {
  const due = await all<TicketRow>(
    env,
    "SELECT * FROM tickets WHERE status = 'open' AND deadline < ? AND overdue_notified_at IS NULL",
    Date.now(),
  );
  for (const t of due) {
    const admins = await verticalAdmins(env, [t.from_team, t.to_team]);
    await notify(env, admins, {
      kind: "ticket.overdue",
      title: `${ticketName(t)} is past its deadline (${TEAM_LABEL[t.from_team]} → ${TEAM_LABEL[t.to_team]}): ${t.subject}`,
      link: link(t.id),
    });
    await run(env, "UPDATE tickets SET overdue_notified_at = ? WHERE id = ?", Date.now(), t.id);
  }
  return due.length;
}

// ---------- DSA tickets (public: the /dsa form and status page, no sign-in) ----------
// A DSA raises a ticket to CRM and keeps its reference (like a flight PNR) to check it later.
// The reference is the only key, so it carries a random suffix; staff work the ticket in NB 360 as usual.

const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
function refSuffix() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map((x) => REF_ALPHABET[x % REF_ALPHABET.length]).join("");
}
const normRef = (v: unknown) => str(v).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 40);

async function dsaTicket(env: Env, ref: unknown) {
  const r = normRef(ref);
  if (!/^DSAT\d{6}-[A-Z0-9]{6}$/.test(r)) throw new UserError("Check the reference: it looks like DSAT000123-AB7KQM.");
  const t = await one<TicketRow>(env, "SELECT * FROM tickets WHERE ref = ?", r);
  if (!t) throw new UserError("No ticket has this reference. Check it and try again.");
  return t;
}

/** What the DSA sees: never internal notes (assignments, escalations, passing on) or staff names. */
async function dsaView(env: Env, t: TicketRow) {
  const msgs = await all<{ side: string; kind: string; body: string; created_at: number }>(
    env,
    "SELECT side, kind, body, created_at FROM ticket_messages WHERE ticket_id = ? AND kind IN ('message', 'closed') ORDER BY created_at",
    t.id,
  );
  return {
    ref: t.ref!,
    no: ticketName(t),
    subject: t.subject,
    category: t.category === "other" ? `Other: ${t.other_text ?? ""}` : categoryLabel(t.from_team, t.to_team, t.category),
    description: t.description,
    details: detailsOf(t),
    status: t.status as "open" | "closed",
    waitingOn: t.waiting_on === "raiser" ? ("you" as const) : ("nobroker" as const),
    raisedAt: t.created_at,
    answerBy: t.deadline,
    closedAt: t.closed_at,
    rating: t.rating_tat === null ? null : { tat: t.rating_tat, quality: t.rating_quality },
    messages: msgs.map((m) => ({
      from: m.side === "raiser" ? ("you" as const) : ("nobroker" as const),
      kind: m.kind as "message" | "closed",
      body: m.body,
      at: m.created_at,
    })),
  };
}

export const dsaHandlers = {
  "dsa.options": async () => ({ categories: categoriesFor("dsa", "crm"), answerWithinHours: DSA_DEADLINE_MS / 3_600_000 }),

  "dsa.create": async (
    env: Env,
    a: { name: string; firm?: string; mobile: string; email?: string; code?: string; category: string; otherText?: string; subject: string; description: string; details?: { label: string; value: string }[] },
  ) => {
    const name = str(a.name).trim().slice(0, 120);
    const mobile = str(a.mobile).replace(/[^\d+]/g, "");
    const email = str(a.email).trim().toLowerCase().slice(0, 200);
    if (!name) throw new UserError("Add your name.");
    if (!/^(\+?91)?[6-9]\d{9}$/.test(mobile)) throw new UserError("Add a 10-digit Indian mobile number.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Check the email address, or leave it empty.");
    if (!categoriesFor("dsa", "crm").some((c) => c.key === a.category)) throw new UserError("Choose what your query is about.");
    const otherText = str(a.otherText).trim().slice(0, 300);
    if (a.category === "other" && !otherText) throw new UserError('Describe the issue for "Other".');
    const subject = str(a.subject).trim().slice(0, 200);
    if (!subject) throw new UserError("Add a subject.");
    const description = str(a.description).trim().slice(0, 5000);
    if (!description) throw new UserError("Describe your query.");
    const details = (Array.isArray(a.details) ? a.details : [])
      .slice(0, 20)
      .map((d) => ({ label: str(d?.label).trim().slice(0, 80), value: str(d?.value).trim().slice(0, 300) }))
      .filter((d) => d.label && d.value);

    const now = Date.now();
    const id = newId();
    // Next DSA number and a random suffix; the unique index on ref turns a clash into a retry.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await one<{ n: number }>(env, "SELECT MAX(-COALESCE(MIN(number), 0), 0) + 1 AS n FROM tickets");
      const n = row!.n;
      const ref = `DSAT${String(n).padStart(6, "0")}-${refSuffix()}`;
      try {
        await run(
          env,
          `INSERT INTO tickets (id, number, ref, raised_by, from_team, to_team, category, other_text, subject, description, details,
             deadline, status, waiting_on, created_at, last_activity_at, dsa_name, dsa_firm, dsa_mobile, dsa_email, dsa_code)
           VALUES (?, ?, ?, ?, 'dsa', 'crm', ?, ?, ?, ?, ?, ?, 'open', 'handler', ?, ?, ?, ?, ?, ?, ?)`,
          id,
          -n,
          ref,
          DSA_PERSON,
          a.category,
          a.category === "other" ? otherText : null,
          subject,
          description,
          JSON.stringify(details),
          now + DSA_DEADLINE_MS,
          now,
          now,
          name,
          str(a.firm).trim().slice(0, 120) || null,
          mobile,
          email || null,
          str(a.code).trim().slice(0, 60) || null,
        );
      } catch (e) {
        if (/UNIQUE/i.test(String((e as Error).message))) continue;
        throw e;
      }
      await notify(env, await teamMembers(env, "crm"), {
        kind: "ticket.new",
        title: `${ticketName({ number: -n })} from ${name} (DSA): ${subject}`,
        link: link(id),
      });
      return { ref };
    }
    throw new UserError("Couldn't save the ticket just now. Try again.");
  },

  "dsa.status": async (env: Env, a: { ref: string }) => dsaView(env, await dsaTicket(env, a.ref)),

  "dsa.reply": async (env: Env, a: { ref: string; body: string }) => {
    const t = await dsaTicket(env, a.ref);
    if (t.status !== "open") throw new UserError("This ticket is closed. Raise a new one if you need more help.");
    const text = str(a.body).trim().slice(0, 5000);
    if (!text) throw new UserError("Write a reply.");
    await addMessage(env, t.id, DSA_PERSON, "raiser", "message", text);
    await run(env, "UPDATE tickets SET waiting_on = 'handler', last_activity_at = ? WHERE id = ?", Date.now(), t.id);
    await notify(env, t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team), {
      kind: "ticket.reply",
      title: `${ticketName(t)}: ${t.dsa_name ?? "DSA"} (DSA) replied`,
      link: link(t.id),
    });
    return dsaView(env, (await getTicket(env, t.id))!);
  },

  "dsa.close": async (env: Env, a: { ref: string; tat: number; quality: number; comment?: string }) => {
    const t = await dsaTicket(env, a.ref);
    if (t.status !== "open") throw new UserError("This ticket is already closed.");
    for (const s of [a.tat, a.quality]) {
      if (!Number.isInteger(s) || s < 0 || s > 5) throw new UserError("Ratings are whole numbers from 0 to 5.");
    }
    const now = Date.now();
    const note = str(a.comment).trim().slice(0, 1000) || null;
    await run(
      env,
      `UPDATE tickets SET status = 'closed', closed_at = ?, last_activity_at = ?, rating_tat = ?, rating_quality = ?, rating_comment = ? WHERE id = ?`,
      now,
      now,
      a.tat,
      a.quality,
      note,
      t.id,
    );
    await addMessage(env, t.id, DSA_PERSON, "raiser", "closed", `Closed. TAT ${a.tat}/5, quality of resolution ${a.quality}/5.${note ? ` "${note}"` : ""}`);
    await notify(env, t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team), {
      kind: "ticket.closed",
      title: `${ticketName(t)} closed by ${t.dsa_name ?? "the DSA"} (DSA): TAT ${a.tat}/5, quality ${a.quality}/5`,
      link: link(t.id),
    });
    return dsaView(env, (await getTicket(env, t.id))!);
  },
};
