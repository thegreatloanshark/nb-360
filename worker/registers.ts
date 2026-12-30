/**
 * Incidents and the two registers from the escalation brief.
 *
 * - Incidents: one record for a shared outage (a bank portal, PAN verification, Starship). Tickets it affects are
 *   linked to it; when it is restored, their open tickets are marked resolved together and each raiser confirms.
 *   Opened and updated by team admins, Program Management, Banking Alliance and super admins. VHs see a notice in
 *   VH360 while it is open; a DSA whose query is linked sees that it is a known issue.
 * - Hold register: one row per payout hold, with a reason that is never blank, the evidence, an owner, the next
 *   action and its age, until it is released, recovered or cancelled.
 * - Missing-MIS register: one row per case the bank has not confirmed in its MIS, with the first request, the bank
 *   SPOC, each follow-up and the payout waiting on it. When it is received, owners of holds for missing MIS on the
 *   same LAN are told.
 * Payouts, Banking Alliance and BFA keep both registers; every staff member reads them. Both copy to the sheet.
 */
import {
  type Ctx,
  type Env,
  type Person,
  type TicketRow,
  DSA_PERSON,
  UserError,
  accessOf,
  addMessage,
  adminTeams,
  all,
  canView,
  getTicket,
  handlerActed,
  newId,
  notify,
  one,
  raiserSide,
  requireTicketUser,
  run,
  sideOf,
  str,
  summaries,
} from "./api";
import { TEAM_LABEL, ticketName, type TicketTeam } from "../src/nb360/ticketRules";
import { bankKey } from "./routing";
import { sees } from "../src/nb360/access";
import { bankPageFor, canReadTracker, trackerForLan } from "./banks";

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(6, "0");
export const incidentNo = (n: number) => `INC${pad(n)}`;
export const holdNo = (n: number) => `HOLD${pad(n)}`;
export const misNo = (n: number) => `MIS${pad(n)}`;
const today = (now = Date.now()) => new Date(now + IST).toISOString().slice(0, 10);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const daysSince = (date: string, now = Date.now()) => Math.max(0, Math.floor((Date.parse(today(now)) - Date.parse(date)) / DAY));
const lanKey = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const text = (v: unknown, max: number) => str(v).trim().slice(0, max);
const amountOf = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UserError("Enter the amount as a number of rupees.");
  return Math.round(n * 100) / 100;
};
const optDate = (v: unknown, what: string) => {
  const s = str(v).trim();
  if (!s) return null;
  if (!isDate(s)) throw new UserError(`${what}: pick a date.`);
  if (s > today()) throw new UserError(`${what} can't be in the future.`);
  return s;
};

// ---------- Who may do what ----------

const TICKET_TEAMS = Object.keys(TEAM_LABEL).filter((t) => t !== "dsa") as TicketTeam[];
const REGISTER_TEAMS: TicketTeam[] = ["payouts", "banking_alliance", "bfa"];

/** Team admins, Program Management, Banking Alliance and super admins open and update incidents. */
export const canManageIncidents = (p: Person) =>
  !!p.super_admin || adminTeams(p).length > 0 || p.role === "program_management" || p.role === "banking_alliance";
/** Payouts, Banking Alliance and BFA (and their admins, and super admins) keep the Hold and Missing-MIS registers. */
export const canEditRegisters = (p: Person) =>
  !!p.super_admin || REGISTER_TEAMS.includes(p.role as TicketTeam) || adminTeams(p).some((t) => REGISTER_TEAMS.includes(t));

async function staff(ctx: Ctx) {
  return requireTicketUser(ctx);
}
/** The Hold and Missing-MIS registers: every team but Branding (src/nb360/access.ts). */
async function registerReader(ctx: Ctx) {
  const r = await requireTicketUser(ctx);
  if (!sees(accessOf(r.me), "registers")) throw new UserError("The registers are for Payouts, Banking Alliance, BFA and the teams that work with them.");
  return r;
}
async function editor(ctx: Ctx) {
  const r = await staff(ctx);
  if (!canEditRegisters(r.me)) throw new UserError("Only Payouts, Banking Alliance and BFA keep the registers.");
  return r;
}
async function manager(ctx: Ctx) {
  const r = await staff(ctx);
  if (!canManageIncidents(r.me)) throw new UserError("Incidents are opened and updated by team admins, Program Management and Banking Alliance.");
  return r;
}

async function log(env: Env, kind: "incident" | "hold" | "mis", rowId: string, authorId: string, action: string, body = "") {
  await run(
    env,
    "INSERT INTO register_log (id, kind, row_id, author_id, action, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    newId(),
    kind,
    rowId,
    authorId,
    action,
    body,
    Date.now(),
  );
}
async function history(env: Env, kind: "incident" | "hold" | "mis", rowId: string) {
  const rows = await all<{ id: string; action: string; body: string; created_at: number; name: string | null }>(
    env,
    "SELECT l.id, l.action, l.body, l.created_at, p.name FROM register_log l LEFT JOIN people p ON p.id = l.author_id WHERE l.kind = ? AND l.row_id = ? ORDER BY l.created_at DESC",
    kind,
    rowId,
  );
  return rows.map((r) => ({ id: r.id, action: r.action, body: r.body, at: r.created_at, by: r.name ?? "NB 360" }));
}

/** People who can own a register entry: active Payouts, Banking Alliance and BFA people and their admins. */
async function registerOwners(env: Env) {
  const rows = await all<Person>(env, "SELECT * FROM people WHERE active = 1 AND id <> ? ORDER BY name", DSA_PERSON);
  return rows.filter((p) => !p.super_admin && canEditRegisters(p)).map((p) => ({ _id: p.id, name: p.name, team: p.role }));
}
async function checkOwner(env: Env, id: unknown) {
  const s = str(id);
  if (!s) return null;
  const p = await one<Person>(env, "SELECT * FROM people WHERE id = ? AND active = 1", s);
  if (!p || !canEditRegisters(p)) throw new UserError("The owner must be someone in Payouts, Banking Alliance or BFA.");
  return p.id;
}
async function visibleTickets(env: Env, rows: TicketRow[], me: Person, teams: TicketTeam[]) {
  return summaries(env, rows.filter((t) => canView(t, me, teams)));
}

// ---------- Incidents ----------

export type IncidentRow = {
  id: string; number: number; title: string; affects: string; kind: string; description: string; status: string;
  owner_team: TicketTeam; started_at: number; workaround: string | null; workaround_at: number | null;
  restored_at: number | null; verified_at: number | null; show_vh: number; opened_by: string; created_at: number; updated_at: number;
};
export const INCIDENT_KINDS = { bank: "Bank portal or LMS", system: "Our system (Starship, UniView, FastPay)", vendor: "Outside service (PAN, KYC, e-sign)", other: "Other" } as const;
const liveIncident = (i: { status: string }) => i.status === "open" || i.status === "workaround";

function incidentView(i: IncidentRow & { opener?: string | null; tickets?: number; open_tickets?: number }) {
  return {
    _id: i.id,
    no: incidentNo(i.number),
    title: i.title,
    affects: i.affects,
    kind: i.kind as keyof typeof INCIDENT_KINDS,
    description: i.description,
    status: i.status as "open" | "workaround" | "restored" | "verified",
    ownerTeam: i.owner_team,
    startedAt: i.started_at,
    workaround: i.workaround,
    workaroundAt: i.workaround_at,
    restoredAt: i.restored_at,
    verifiedAt: i.verified_at,
    showVh: !!i.show_vh,
    openedBy: i.opener ?? null,
    createdAt: i.created_at,
    tickets: i.tickets ?? 0,
    openTickets: i.open_tickets ?? 0,
    // Time to restore, from when it began (not from when it was opened here).
    hoursDown: Math.round(((i.restored_at ?? Date.now()) - i.started_at) / 360_000) / 10,
  };
}

const INCIDENT_SELECT = `SELECT i.*, p.name AS opener,
  (SELECT COUNT(*) FROM tickets t WHERE t.incident_id = i.id AND t.status <> 'deleted') AS tickets,
  (SELECT COUNT(*) FROM tickets t WHERE t.incident_id = i.id AND t.status IN ('open', 'resolved')) AS open_tickets
  FROM incidents i LEFT JOIN people p ON p.id = i.opened_by`;

/** Open incidents a VH sees as a notice in VH360. */
export async function vhIncidents(env: Env) {
  const rows = await all<IncidentRow>(env, "SELECT * FROM incidents WHERE status IN ('open', 'workaround') AND show_vh = 1 ORDER BY started_at DESC LIMIT 5");
  return rows.map((i) => ({ no: incidentNo(i.number), title: i.title, affects: i.affects, since: i.started_at, workaround: i.workaround }));
}
/** What a DSA or VH sees on a query linked to an open incident. */
export async function outsideIncident(env: Env, t: TicketRow) {
  if (!t.incident_id) return null;
  const i = await one<IncidentRow>(env, "SELECT * FROM incidents WHERE id = ?", t.incident_id);
  return i && liveIncident(i) ? { affects: i.affects, bank: i.kind === "bank", since: i.started_at, workaround: i.workaround } : null;
}

/** Staff-only note on each live ticket linked to an incident, written by NB 360. */
async function noteLinked(env: Env, incidentId: string, body: string) {
  const rows = await all<TicketRow>(env, "SELECT * FROM tickets WHERE incident_id = ? AND status IN ('open', 'resolved')", incidentId);
  for (const t of rows) await addMessage(env, t.id, DSA_PERSON, "handler", "note", body);
  return rows;
}

export const registerHandlers = {
  /** What the incident and register screens need: who can do what, reasons, owners. */
  "registers.options": async (ctx: Ctx, _a: Record<string, never>) => {
    const { me } = await staff(ctx);
    return {
      canManageIncidents: canManageIncidents(me),
      canEditRegisters: canEditRegisters(me),
      holdReasons: Object.entries(HOLD_REASONS).map(([code, label]) => ({ code, label })),
      incidentKinds: Object.entries(INCIDENT_KINDS).map(([code, label]) => ({ code, label })),
      teams: TICKET_TEAMS.map((t) => ({ team: t, label: TEAM_LABEL[t] })),
      owners: await registerOwners(ctx.env),
      today: today(),
    };
  },

  "incidents.list": async (ctx: Ctx, a: { view?: "live" | "closed" | "all" }) => {
    await staff(ctx);
    const where = a?.view === "closed" ? "WHERE i.status IN ('restored', 'verified')" : a?.view === "all" ? "" : "WHERE i.status IN ('open', 'workaround')";
    const rows = await all<IncidentRow & { opener: string | null; tickets: number; open_tickets: number }>(
      ctx.env,
      `${INCIDENT_SELECT} ${where} ORDER BY CASE WHEN i.status IN ('open', 'workaround') THEN 0 ELSE 1 END, i.started_at DESC LIMIT 200`,
    );
    return rows.map(incidentView);
  },

  "incidents.get": async (ctx: Ctx, a: { id: string }) => {
    const { me, teams } = await staff(ctx);
    const i = await one<IncidentRow & { opener: string | null; tickets: number; open_tickets: number }>(ctx.env, `${INCIDENT_SELECT} WHERE i.id = ?`, str(a?.id));
    if (!i) return null;
    const linked = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE incident_id = ? AND status <> 'deleted' ORDER BY created_at", i.id);
    return {
      incident: incidentView(i),
      tickets: await visibleTickets(ctx.env, linked, me, teams),
      hiddenTickets: linked.filter((t) => !canView(t, me, teams)).length,
      log: await history(ctx.env, "incident", i.id),
      can: { update: canManageIncidents(me) },
    };
  },

  "incidents.create": async (
    ctx: Ctx,
    a: { title: string; affects: string; kind: string; description?: string; ownerTeam: string; startedAt?: number; workaround?: string; showVh?: boolean; ticketId?: string },
  ) => {
    const { me, teams } = await manager(ctx);
    const title = text(a?.title, 120);
    const affects = text(a?.affects, 80);
    if (!title) throw new UserError("Give the incident a title, e.g. “BOM portal login failing”.");
    if (!affects) throw new UserError("Say which bank portal or system is affected.");
    if (!(a?.kind in INCIDENT_KINDS)) throw new UserError("Pick what kind of outage it is.");
    if (!TICKET_TEAMS.includes(a?.ownerTeam as TicketTeam)) throw new UserError("Pick the team working on it.");
    const now = Date.now();
    const started = typeof a?.startedAt === "number" && Number.isFinite(a.startedAt) ? Math.min(a.startedAt, now) : now;
    if (started < now - 90 * DAY) throw new UserError("The start can be at most 90 days ago.");
    const workaround = text(a?.workaround, 1000);
    const id = newId();
    await run(
      ctx.env,
      `INSERT INTO incidents (id, number, title, affects, kind, description, status, owner_team, started_at, workaround, workaround_at, show_vh, opened_by, created_at, updated_at)
       VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM incidents), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      title,
      affects,
      a.kind,
      text(a?.description, 4000),
      workaround ? "workaround" : "open",
      a.ownerTeam,
      started,
      workaround || null,
      workaround ? now : null,
      a?.showVh === false ? 0 : 1,
      me.id,
      now,
      now,
    );
    const i = (await one<IncidentRow>(ctx.env, "SELECT * FROM incidents WHERE id = ?", id))!;
    await log(ctx.env, "incident", id, me.id, "opened", workaround ? `Workaround: ${workaround}` : "");
    if (a?.ticketId) await linkTicket(ctx.env, me, teams, str(a.ticketId), i);
    // Everyone who would field the calls hears about it: every team's admins, the team working it, and super admins.
    const admins = (await all<Person>(ctx.env, "SELECT * FROM people WHERE active = 1")).filter((p) => p.super_admin || adminTeams(p).length || p.role === a.ownerTeam);
    await notify(ctx.env, admins.map((p) => p.id).filter((x) => x !== me.id), {
      kind: "incident.opened",
      title: `${incidentNo(i.number)} opened: ${affects}: ${title}`,
      link: `#incidents:${id}`,
    });
    return { id, no: incidentNo(i.number) };
  },

  /** Updates: a note, a workaround, restored (resolves its open tickets), verified, reopened, or edited details. */
  "incidents.update": async (
    ctx: Ctx,
    a: { id: string; action: "note" | "workaround" | "restored" | "verified" | "reopen" | "edit"; body?: string; title?: string; affects?: string; description?: string; showVh?: boolean; ownerTeam?: string },
  ) => {
    const { me } = await manager(ctx);
    const i = await one<IncidentRow>(ctx.env, "SELECT * FROM incidents WHERE id = ?", str(a?.id));
    if (!i) throw new UserError("Incident not found.");
    const body = text(a?.body, 2000);
    const now = Date.now();
    const no = incidentNo(i.number);
    const touch = () => run(ctx.env, "UPDATE incidents SET updated_at = ? WHERE id = ?", now, i.id);
    switch (a?.action) {
      case "note": {
        if (!body) throw new UserError("Write the update.");
        await log(ctx.env, "incident", i.id, me.id, "note", body);
        await touch();
        return null;
      }
      case "workaround": {
        if (!liveIncident(i)) throw new UserError("This incident is no longer open.");
        if (!body) throw new UserError("Describe the workaround.");
        await run(ctx.env, "UPDATE incidents SET status = 'workaround', workaround = ?, workaround_at = ?, updated_at = ? WHERE id = ?", body, now, now, i.id);
        await log(ctx.env, "incident", i.id, me.id, "workaround", body);
        await noteLinked(ctx.env, i.id, `${no} (${i.affects}): workaround: ${body}`);
        return null;
      }
      case "restored": {
        if (!liveIncident(i)) throw new UserError("This incident is not open.");
        if (!body) throw new UserError("Say what was fixed, and the evidence (e.g. bank's confirmation, test login).");
        await run(ctx.env, "UPDATE incidents SET status = 'restored', restored_at = ?, updated_at = ? WHERE id = ?", now, now, i.id);
        // Its open tickets are marked resolved together; each raiser confirms and closes, or says it isn't fixed.
        const open = await all<TicketRow>(ctx.env, "SELECT * FROM tickets WHERE incident_id = ? AND status = 'open' AND to_team <> 'dsa'", i.id);
        const when = new Date(now).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
        for (const t of open) {
          await run(
            ctx.env,
            "UPDATE tickets SET status = 'resolved', waiting_on = 'raiser', resolved_at = ?, resolved_by = ?, resolution = ?, last_activity_at = ? WHERE id = ? AND status = 'open'",
            now,
            me.id,
            JSON.stringify({ evidence: [{ label: "Incident", value: `${no} restored on ${when}` }], note: body }),
            now,
            t.id,
          );
          await handlerActed(ctx.env, t, true);
          await addMessage(ctx.env, t.id, me.id, "handler", "resolved", `Marked resolved: ${i.affects} is working again (${no}). ${body}`);
          await notify(ctx.env, (await raiserSide(ctx.env, t)).filter((p) => p !== me.id), {
            kind: "ticket.resolved",
            title: `${ticketName(t)} marked resolved: ${i.affects} is working again. Confirm and close it, or say it isn't fixed`,
            link: `#tickets:${t.id}`,
          });
        }
        await log(ctx.env, "incident", i.id, me.id, "restored", `${body}${open.length ? ` · ${open.length} open ticket${open.length === 1 ? "" : "s"} marked resolved` : ""}`);
        return { resolved: open.length };
      }
      case "verified": {
        if (i.status !== "restored") throw new UserError("Mark it restored first.");
        await run(ctx.env, "UPDATE incidents SET status = 'verified', verified_at = ?, updated_at = ? WHERE id = ?", now, now, i.id);
        await log(ctx.env, "incident", i.id, me.id, "verified", body);
        return null;
      }
      case "reopen": {
        if (liveIncident(i)) throw new UserError("This incident is already open.");
        if (!body) throw new UserError("Say what's failing again.");
        await run(ctx.env, "UPDATE incidents SET status = 'open', restored_at = NULL, verified_at = NULL, updated_at = ? WHERE id = ?", now, i.id);
        await log(ctx.env, "incident", i.id, me.id, "reopened", body);
        await noteLinked(ctx.env, i.id, `${no} (${i.affects}) reopened: ${body}`);
        return null;
      }
      case "edit": {
        const title = text(a?.title, 120) || i.title;
        const affects = text(a?.affects, 80) || i.affects;
        const owner = TICKET_TEAMS.includes(a?.ownerTeam as TicketTeam) ? (a.ownerTeam as TicketTeam) : i.owner_team;
        const description = a?.description === undefined ? i.description : text(a.description, 4000);
        const showVh = a?.showVh === undefined ? i.show_vh : a.showVh ? 1 : 0;
        await run(ctx.env, "UPDATE incidents SET title = ?, affects = ?, owner_team = ?, description = ?, show_vh = ?, updated_at = ? WHERE id = ?", title, affects, owner, description, showVh, now, i.id);
        const changed = [
          title !== i.title && `title “${title}”`,
          affects !== i.affects && `affects ${affects}`,
          owner !== i.owner_team && `worked by ${TEAM_LABEL[owner]}`,
          description !== i.description && "description",
          showVh !== i.show_vh && (showVh ? "shown to VHs" : "hidden from VHs"),
        ].filter(Boolean);
        if (changed.length) await log(ctx.env, "incident", i.id, me.id, "edited", changed.join(", "));
        return null;
      }
      default:
        throw new UserError("Unknown update.");
    }
  },

  /** Link a ticket to an open incident (or unlink it). Anyone on either side of the ticket. */
  "incidents.link": async (ctx: Ctx, a: { ticketId: string; incidentId: string | null }) => {
    const { me, teams } = await staff(ctx);
    if (!a?.incidentId) {
      const t = await getTicket(ctx.env, a?.ticketId);
      if (!t || !canView(t, me, teams)) throw new UserError("Ticket not found.");
      if (sideOf(t, teams, me) === null && !me.super_admin) throw new UserError("Only the two teams on this ticket can change its incident.");
      if (!t.incident_id) return null;
      const i = await one<IncidentRow>(ctx.env, "SELECT * FROM incidents WHERE id = ?", t.incident_id);
      await run(ctx.env, "UPDATE tickets SET incident_id = NULL WHERE id = ?", t.id);
      await addMessage(ctx.env, t.id, me.id, sideOf(t, teams, me) ?? "handler", "note", `Unlinked from incident ${i ? incidentNo(i.number) : ""}.`);
      if (i) await log(ctx.env, "incident", i.id, me.id, "unlinked", ticketName(t));
      return null;
    }
    const i = await one<IncidentRow>(ctx.env, "SELECT * FROM incidents WHERE id = ?", str(a.incidentId));
    if (!i) throw new UserError("Incident not found.");
    await linkTicket(ctx.env, me, teams, str(a?.ticketId), i);
    return null;
  },

  /** The incident, register entries and linking choices shown on a ticket. */
  "registers.forTicket": async (ctx: Ctx, a: { id: string }) => {
    const { me, teams } = await staff(ctx);
    const t = await getTicket(ctx.env, a?.id);
    if (!t || !canView(t, me, teams)) return null;
    const incident = t.incident_id ? await one<IncidentRow & { opener: string | null; tickets: number; open_tickets: number }>(ctx.env, `${INCIDENT_SELECT} WHERE i.id = ?`, t.incident_id) : null;
    const lan = lanKey(t.case_lan);
    const holds = await all<HoldRow & { owner: string | null }>(
      ctx.env,
      `${HOLD_SELECT} WHERE h.ticket_id = ? ${lan ? "OR UPPER(TRIM(h.lan)) = ?" : ""} ORDER BY h.created_at DESC LIMIT 20`,
      ...(lan ? [t.id, lan] : [t.id]),
    );
    const mis = await all<MisRow & { owner: string | null }>(
      ctx.env,
      `${MIS_SELECT} WHERE m.ticket_id = ? ${lan ? "OR UPPER(TRIM(m.lan)) = ?" : ""} ORDER BY m.created_at DESC LIMIT 20`,
      ...(lan ? [t.id, lan] : [t.id]),
    );
    const live = t.status === "open" || t.status === "resolved";
    const canLink = live && (sideOf(t, teams, me) !== null || !!me.super_admin);
    return {
      incident: incident ? incidentView(incident) : null,
      openIncidents: canLink
        ? (await all<IncidentRow>(ctx.env, "SELECT * FROM incidents WHERE status IN ('open', 'workaround') ORDER BY started_at DESC LIMIT 50")).map((i) => ({
            _id: i.id,
            label: `${incidentNo(i.number)} · ${i.affects}: ${i.title}`,
          }))
        : [],
      holds: holds.map(holdView),
      mis: mis.map(misView),
      bankPage: await bankPageFor(ctx.env, t.case_bank),
      tracker: lan && canReadTracker(me) ? await trackerForLan(ctx.env, lan) : [],
      can: { link: canLink, editRegisters: canEditRegisters(me) && t.status !== "deleted", openIncident: canManageIncidents(me) && live },
      prefill: {
        lan: t.case_lan ?? "",
        bank: t.case_bank ?? "",
        dsaCode: t.dsa_code ?? "",
        dsaName: t.dsa_name ?? "",
        amount: t.case_amount,
        caseDate: t.case_date ?? "",
      },
    };
  },

  // ---------- Hold register ----------

  "holds.list": async (ctx: Ctx, a: { view?: "open" | "closed" | "all"; search?: string }) => {
    await registerReader(ctx);
    const view = a?.view ?? "open";
    const where = view === "open" ? "h.status IN ('on_hold', 'release_requested')" : view === "closed" ? "h.status IN ('released', 'recovered', 'cancelled')" : "1 = 1";
    const s = text(a?.search, 60).toUpperCase();
    const n = s.match(/^HOLD0*(\d+)$/)?.[1];
    const rows = await all<HoldRow & { owner: string | null }>(
      ctx.env,
      `${HOLD_SELECT} WHERE ${where} ${s ? "AND (UPPER(h.lan) LIKE ? OR UPPER(COALESCE(h.dsa_code, '')) LIKE ? OR UPPER(COALESCE(h.dsa_name, '')) LIKE ? OR UPPER(h.bank) LIKE ? OR h.number = ?)" : ""}
       ORDER BY ${view === "open" ? "h.held_since ASC, h.created_at ASC" : "COALESCE(h.closed_at, h.updated_at) DESC"} LIMIT 500`,
      ...(s ? [`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`, n ? Number(n) : -1] : []),
    );
    const open = await all<{ amount: number | null; held_since: string }>(ctx.env, "SELECT amount, held_since FROM holds WHERE status IN ('on_hold', 'release_requested')");
    return {
      rows: rows.map(holdView),
      summary: {
        open: open.length,
        amount: open.reduce((x, r) => x + (r.amount ?? 0), 0),
        over30: open.filter((r) => daysSince(r.held_since) > 30).length,
        noReasonEvidence: rows.filter((r) => (r.status === "on_hold" || r.status === "release_requested") && !r.evidence.trim()).length,
      },
    };
  },

  "holds.get": async (ctx: Ctx, a: { id: string }) => {
    const { me, teams } = await registerReader(ctx);
    const h = await one<HoldRow & { owner: string | null }>(ctx.env, `${HOLD_SELECT} WHERE h.id = ?`, str(a?.id));
    if (!h) return null;
    return {
      hold: holdView(h),
      tickets: await visibleTickets(ctx.env, await casesTickets(ctx.env, h.lan, h.ticket_id), me, teams),
      mis: (await all<MisRow & { owner: string | null }>(ctx.env, `${MIS_SELECT} WHERE UPPER(TRIM(m.lan)) = ? ORDER BY m.created_at DESC`, lanKey(h.lan))).map(misView),
      log: await history(ctx.env, "hold", h.id),
      can: { edit: canEditRegisters(me) },
    };
  },

  "holds.save": async (
    ctx: Ctx,
    a: {
      id?: string; lan: string; bank: string; dsaCode?: string; dsaName?: string; amount?: number | string | null; reason: string; reasonNote?: string;
      evidence?: string; heldSince: string; ownerId?: string; nextAction?: string; nextActionDue?: string; ticketId?: string;
    },
  ) => {
    const { me, teams } = await editor(ctx);
    const lan = text(a?.lan, 40).toUpperCase();
    const bank = text(a?.bank, 60);
    if (!lan) throw new UserError("Enter the LAN.");
    if (!bank) throw new UserError("Enter the bank.");
    if (!(a?.reason in HOLD_REASONS)) throw new UserError("Pick why it's on hold: the reason is never left blank.");
    const reasonNote = text(a?.reasonNote, 500);
    if (a.reason === "other" && !reasonNote) throw new UserError("Say why it's on hold.");
    const heldSince = optDate(a?.heldSince, "On hold since");
    if (!heldSince) throw new UserError("Pick the date it went on hold.");
    const due = str(a?.nextActionDue).trim();
    if (due && !isDate(due)) throw new UserError("Next action by: pick a date.");
    const amount = amountOf(a?.amount);
    const owner = await checkOwner(ctx.env, a?.ownerId);
    const f = {
      lan, bank, dsa_code: text(a?.dsaCode, 20).toUpperCase() || null, dsa_name: text(a?.dsaName, 100) || null, amount, reason: a.reason,
      reason_note: reasonNote, evidence: text(a?.evidence, 2000), held_since: heldSince, owner_id: owner, next_action: text(a?.nextAction, 500), next_action_due: due || null,
    };
    const now = Date.now();
    if (!a?.id) {
      const dup = await one<HoldRow>(
        ctx.env,
        "SELECT * FROM holds WHERE UPPER(TRIM(lan)) = ? AND reason = ? AND status IN ('on_hold', 'release_requested')",
        lanKey(lan),
        a.reason,
      );
      if (dup && bankKey(dup.bank) === bankKey(bank)) throw new UserError(`This hold is already in the register as ${holdNo(dup.number)}.`);
      let ticketId: string | null = null;
      if (a?.ticketId) {
        const t = await getTicket(ctx.env, a.ticketId);
        if (t && canView(t, me, teams)) ticketId = t.id;
      }
      const id = newId();
      await run(
        ctx.env,
        `INSERT INTO holds (id, number, lan, bank, dsa_code, dsa_name, amount, reason, reason_note, evidence, held_since, owner_id, next_action, next_action_due, ticket_id, created_by, created_at, updated_at)
         VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM holds), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, f.lan, f.bank, f.dsa_code, f.dsa_name, f.amount, f.reason, f.reason_note, f.evidence, f.held_since, f.owner_id, f.next_action, f.next_action_due, ticketId, me.id, now, now,
      );
      const h = (await one<HoldRow>(ctx.env, "SELECT * FROM holds WHERE id = ?", id))!;
      await log(ctx.env, "hold", id, me.id, "added", `${HOLD_REASONS[f.reason as HoldReason]}${f.reason_note ? `: ${f.reason_note}` : ""}`);
      if (ticketId) await addMessage(ctx.env, ticketId, me.id, sideOfOr(await getTicket(ctx.env, ticketId), teams, me), "note", `Added to the Hold register as ${holdNo(h.number)}.`);
      if (owner && owner !== me.id) await notify(ctx.env, [owner], { kind: "hold.owner", title: `${holdNo(h.number)} (LAN ${lan}, ${bank}) is yours to clear`, link: `#registers:hold:${id}` });
      return { id, no: holdNo(h.number) };
    }
    const old = await one<HoldRow>(ctx.env, "SELECT * FROM holds WHERE id = ?", str(a.id));
    if (!old) throw new UserError("Hold not found.");
    const changed = (Object.keys(f) as (keyof typeof f)[]).filter((k) => String(f[k] ?? "") !== String((old as Record<string, unknown>)[k] ?? ""));
    if (!changed.length) return { id: old.id, no: holdNo(old.number) };
    await run(
      ctx.env,
      `UPDATE holds SET lan = ?, bank = ?, dsa_code = ?, dsa_name = ?, amount = ?, reason = ?, reason_note = ?, evidence = ?, held_since = ?, owner_id = ?, next_action = ?, next_action_due = ?, updated_at = ? WHERE id = ?`,
      f.lan, f.bank, f.dsa_code, f.dsa_name, f.amount, f.reason, f.reason_note, f.evidence, f.held_since, f.owner_id, f.next_action, f.next_action_due, now, old.id,
    );
    await log(ctx.env, "hold", old.id, me.id, "edited", changed.map((k) => HOLD_FIELD[k]).join(", "));
    if (owner && owner !== old.owner_id && owner !== me.id)
      await notify(ctx.env, [owner], { kind: "hold.owner", title: `${holdNo(old.number)} (LAN ${lan}, ${bank}) is yours to clear`, link: `#registers:hold:${old.id}` });
    return { id: old.id, no: holdNo(old.number) };
  },

  /** A note, release asked for, released (with the reference), recovered, cancelled, or reopened. */
  "holds.action": async (ctx: Ctx, a: { id: string; action: "note" | "release_requested" | "released" | "recovered" | "cancelled" | "reopen"; body?: string; ref?: string; amount?: number | string }) => {
    const { me } = await editor(ctx);
    const h = await one<HoldRow>(ctx.env, "SELECT * FROM holds WHERE id = ?", str(a?.id));
    if (!h) throw new UserError("Hold not found.");
    const body = text(a?.body, 2000);
    const ref = text(a?.ref, 80);
    const now = Date.now();
    const open = h.status === "on_hold" || h.status === "release_requested";
    const set = async (status: string, closed: boolean, extra = "") =>
      run(ctx.env, `UPDATE holds SET status = ?, closed_at = ?, updated_at = ?${extra} WHERE id = ?`, status, closed ? now : null, now, h.id);
    switch (a?.action) {
      case "note":
        if (!body) throw new UserError("Write the update.");
        await log(ctx.env, "hold", h.id, me.id, "note", body);
        await run(ctx.env, "UPDATE holds SET updated_at = ? WHERE id = ?", now, h.id);
        break;
      case "release_requested":
        if (h.status !== "on_hold") throw new UserError("Release can be asked for only while it's on hold.");
        await set("release_requested", false);
        await log(ctx.env, "hold", h.id, me.id, "release requested", body);
        break;
      case "released":
        if (!open) throw new UserError("This hold is already closed.");
        if (!ref) throw new UserError("Add the release reference: the UTR, or the approval.");
        await run(ctx.env, "UPDATE holds SET status = 'released', release_ref = ?, closed_at = ?, updated_at = ? WHERE id = ?", ref, now, now, h.id);
        await log(ctx.env, "hold", h.id, me.id, "released", `${ref}${body ? ` · ${body}` : ""}`);
        break;
      case "recovered": {
        if (!open) throw new UserError("This hold is already closed.");
        const amt = amountOf(a?.amount);
        if (amt === null) throw new UserError("Enter the amount recovered.");
        await run(ctx.env, "UPDATE holds SET status = 'recovered', recovery_amount = ?, release_ref = ?, closed_at = ?, updated_at = ? WHERE id = ?", amt, ref || null, now, now, h.id);
        await log(ctx.env, "hold", h.id, me.id, "recovered", `₹${amt.toLocaleString("en-IN")}${ref ? ` · ${ref}` : ""}${body ? ` · ${body}` : ""}`);
        break;
      }
      case "cancelled":
        if (!open) throw new UserError("This hold is already closed.");
        if (!body) throw new UserError("Say why it's being taken off the register.");
        await set("cancelled", true);
        await log(ctx.env, "hold", h.id, me.id, "cancelled", body);
        break;
      case "reopen":
        if (open) throw new UserError("This hold is still open.");
        if (!body) throw new UserError("Say why it's back on hold.");
        await run(ctx.env, "UPDATE holds SET status = 'on_hold', closed_at = NULL, updated_at = ? WHERE id = ?", now, h.id);
        await log(ctx.env, "hold", h.id, me.id, "back on hold", body);
        break;
      default:
        throw new UserError("Unknown update.");
    }
    if (h.owner_id && h.owner_id !== me.id && a.action !== "note")
      await notify(ctx.env, [h.owner_id], { kind: "hold.update", title: `${holdNo(h.number)} (LAN ${h.lan}): ${HOLD_ACTION[a.action]} by ${me.name}`, link: `#registers:hold:${h.id}` });
    return null;
  },

  // ---------- Missing-MIS register ----------

  "mis.list": async (ctx: Ctx, a: { view?: "missing" | "closed" | "all"; search?: string }) => {
    await registerReader(ctx);
    const view = a?.view ?? "missing";
    const where = view === "missing" ? "m.status = 'missing'" : view === "closed" ? "m.status IN ('received', 'not_needed')" : "1 = 1";
    const s = text(a?.search, 60).toUpperCase();
    const n = s.match(/^MIS0*(\d+)$/)?.[1];
    const rows = await all<MisRow & { owner: string | null }>(
      ctx.env,
      `${MIS_SELECT} WHERE ${where} ${s ? "AND (UPPER(m.lan) LIKE ? OR UPPER(COALESCE(m.dsa_code, '')) LIKE ? OR UPPER(COALESCE(m.dsa_name, '')) LIKE ? OR UPPER(m.bank) LIKE ? OR m.number = ?)" : ""}
       ORDER BY ${view === "missing" ? "m.first_requested_on ASC, m.created_at ASC" : "COALESCE(m.closed_at, m.updated_at) DESC"} LIMIT 500`,
      ...(s ? [`%${s}%`, `%${s}%`, `%${s}%`, `%${s}%`, n ? Number(n) : -1] : []),
    );
    const open = await all<{ payout_impact: number | null; last_followup_at: number | null; created_at: number; bank: string }>(
      ctx.env,
      "SELECT payout_impact, last_followup_at, created_at, bank FROM missing_mis WHERE status = 'missing'",
    );
    const banks = new Map<string, { bank: string; cases: number; impact: number }>();
    for (const r of open) {
      const k = bankKey(r.bank);
      const b = banks.get(k) ?? { bank: r.bank.trim(), cases: 0, impact: 0 };
      b.cases++;
      b.impact += r.payout_impact ?? 0;
      banks.set(k, b);
    }
    return {
      rows: rows.map(misView),
      summary: {
        missing: open.length,
        impact: open.reduce((x, r) => x + (r.payout_impact ?? 0), 0),
        // No follow-up in the last 3 days (counting from when it was added, if never followed up).
        stale: open.filter((r) => Date.now() - (r.last_followup_at ?? r.created_at) > 3 * DAY).length,
        byBank: [...banks.values()].sort((x, y) => y.cases - x.cases),
      },
    };
  },

  "mis.get": async (ctx: Ctx, a: { id: string }) => {
    const { me, teams } = await registerReader(ctx);
    const m = await one<MisRow & { owner: string | null }>(ctx.env, `${MIS_SELECT} WHERE m.id = ?`, str(a?.id));
    if (!m) return null;
    return {
      mis: misView(m),
      tickets: await visibleTickets(ctx.env, await casesTickets(ctx.env, m.lan, m.ticket_id), me, teams),
      holds: (await all<HoldRow & { owner: string | null }>(ctx.env, `${HOLD_SELECT} WHERE UPPER(TRIM(h.lan)) = ? ORDER BY h.created_at DESC`, lanKey(m.lan))).map(holdView),
      log: await history(ctx.env, "mis", m.id),
      can: { edit: canEditRegisters(me) },
    };
  },

  "mis.save": async (
    ctx: Ctx,
    a: {
      id?: string; bank: string; lan: string; dsaCode?: string; dsaName?: string; disbursedOn?: string; firstRequestedOn: string; bankSpoc?: string;
      payoutImpact?: number | string | null; impactNote?: string; ownerId?: string; ticketId?: string;
    },
  ) => {
    const { me, teams } = await editor(ctx);
    const lan = text(a?.lan, 40).toUpperCase();
    const bank = text(a?.bank, 60);
    if (!bank) throw new UserError("Enter the bank.");
    if (!lan) throw new UserError("Enter the LAN.");
    const first = optDate(a?.firstRequestedOn, "First asked of the bank on");
    if (!first) throw new UserError("Pick the date MIS was first asked of the bank.");
    const disbursed = optDate(a?.disbursedOn, "Disbursed on");
    if (disbursed && disbursed > first) throw new UserError("MIS can't have been asked for before the disbursement.");
    const owner = await checkOwner(ctx.env, a?.ownerId);
    const f = {
      bank, lan, dsa_code: text(a?.dsaCode, 20).toUpperCase() || null, dsa_name: text(a?.dsaName, 100) || null, disbursed_on: disbursed,
      first_requested_on: first, bank_spoc: text(a?.bankSpoc, 200), payout_impact: amountOf(a?.payoutImpact), impact_note: text(a?.impactNote, 500), owner_id: owner,
    };
    const now = Date.now();
    if (!a?.id) {
      const dup = (await all<MisRow>(ctx.env, "SELECT * FROM missing_mis WHERE UPPER(TRIM(lan)) = ? AND status = 'missing'", lanKey(lan))).find((r) => bankKey(r.bank) === bankKey(bank));
      if (dup) throw new UserError(`This case is already in the register as ${misNo(dup.number)}.`);
      let ticketId: string | null = null;
      if (a?.ticketId) {
        const t = await getTicket(ctx.env, a.ticketId);
        if (t && canView(t, me, teams)) ticketId = t.id;
      }
      const id = newId();
      await run(
        ctx.env,
        `INSERT INTO missing_mis (id, number, bank, lan, dsa_code, dsa_name, disbursed_on, first_requested_on, bank_spoc, payout_impact, impact_note, owner_id, ticket_id, created_by, created_at, updated_at)
         VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM missing_mis), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, f.bank, f.lan, f.dsa_code, f.dsa_name, f.disbursed_on, f.first_requested_on, f.bank_spoc, f.payout_impact, f.impact_note, f.owner_id, ticketId, me.id, now, now,
      );
      const m = (await one<MisRow>(ctx.env, "SELECT * FROM missing_mis WHERE id = ?", id))!;
      await log(ctx.env, "mis", id, me.id, "added", f.bank_spoc ? `Bank SPOC: ${f.bank_spoc}` : "");
      if (ticketId) await addMessage(ctx.env, ticketId, me.id, sideOfOr(await getTicket(ctx.env, ticketId), teams, me), "note", `Added to the Missing-MIS register as ${misNo(m.number)}.`);
      if (owner && owner !== me.id) await notify(ctx.env, [owner], { kind: "mis.owner", title: `${misNo(m.number)} (LAN ${lan}, ${bank}): chase the bank for MIS`, link: `#registers:mis:${id}` });
      return { id, no: misNo(m.number) };
    }
    const old = await one<MisRow>(ctx.env, "SELECT * FROM missing_mis WHERE id = ?", str(a.id));
    if (!old) throw new UserError("Entry not found.");
    const changed = (Object.keys(f) as (keyof typeof f)[]).filter((k) => String(f[k] ?? "") !== String((old as Record<string, unknown>)[k] ?? ""));
    if (!changed.length) return { id: old.id, no: misNo(old.number) };
    await run(
      ctx.env,
      `UPDATE missing_mis SET bank = ?, lan = ?, dsa_code = ?, dsa_name = ?, disbursed_on = ?, first_requested_on = ?, bank_spoc = ?, payout_impact = ?, impact_note = ?, owner_id = ?, updated_at = ? WHERE id = ?`,
      f.bank, f.lan, f.dsa_code, f.dsa_name, f.disbursed_on, f.first_requested_on, f.bank_spoc, f.payout_impact, f.impact_note, f.owner_id, now, old.id,
    );
    await log(ctx.env, "mis", old.id, me.id, "edited", changed.map((k) => MIS_FIELD[k]).join(", "));
    if (owner && owner !== old.owner_id && owner !== me.id)
      await notify(ctx.env, [owner], { kind: "mis.owner", title: `${misNo(old.number)} (LAN ${lan}, ${bank}): chase the bank for MIS`, link: `#registers:mis:${old.id}` });
    return { id: old.id, no: misNo(old.number) };
  },

  /** A follow-up with the bank, a note, received, not needed, or reopened. */
  "mis.action": async (ctx: Ctx, a: { id: string; action: "followup" | "note" | "received" | "not_needed" | "reopen"; body?: string }) => {
    const { me } = await editor(ctx);
    const m = await one<MisRow>(ctx.env, "SELECT * FROM missing_mis WHERE id = ?", str(a?.id));
    if (!m) throw new UserError("Entry not found.");
    const body = text(a?.body, 2000);
    const now = Date.now();
    const no = misNo(m.number);
    switch (a?.action) {
      case "followup":
        if (m.status !== "missing") throw new UserError("This MIS is no longer missing.");
        if (!body) throw new UserError("Say who you followed up with and what they said.");
        await run(ctx.env, "UPDATE missing_mis SET last_followup_at = ?, followups = followups + 1, updated_at = ? WHERE id = ?", now, now, m.id);
        await log(ctx.env, "mis", m.id, me.id, "followed up", body);
        break;
      case "note":
        if (!body) throw new UserError("Write the update.");
        await log(ctx.env, "mis", m.id, me.id, "note", body);
        await run(ctx.env, "UPDATE missing_mis SET updated_at = ? WHERE id = ?", now, m.id);
        break;
      case "received": {
        if (m.status !== "missing") throw new UserError("This MIS is no longer missing.");
        await run(ctx.env, "UPDATE missing_mis SET status = 'received', closed_at = ?, updated_at = ? WHERE id = ?", now, now, m.id);
        await log(ctx.env, "mis", m.id, me.id, "received", body);
        // Holds waiting on this MIS can now be cleared: tell their owners.
        const holds = (await all<HoldRow>(ctx.env, "SELECT * FROM holds WHERE UPPER(TRIM(lan)) = ? AND reason = 'missing_mis' AND status IN ('on_hold', 'release_requested')", lanKey(m.lan))).filter(
          (h) => bankKey(h.bank) === bankKey(m.bank),
        );
        for (const h of holds) {
          await log(ctx.env, "hold", h.id, me.id, "MIS received", `${no}: the bank's MIS is in, so this hold can be cleared.`);
          if (h.owner_id && h.owner_id !== me.id)
            await notify(ctx.env, [h.owner_id], { kind: "hold.mis", title: `MIS received for LAN ${h.lan}: ${holdNo(h.number)} can be cleared`, link: `#registers:hold:${h.id}` });
        }
        return { holds: holds.length };
      }
      case "not_needed":
        if (m.status !== "missing") throw new UserError("This MIS is no longer missing.");
        if (!body) throw new UserError("Say why it's no longer needed.");
        await run(ctx.env, "UPDATE missing_mis SET status = 'not_needed', closed_at = ?, updated_at = ? WHERE id = ?", now, now, m.id);
        await log(ctx.env, "mis", m.id, me.id, "not needed", body);
        break;
      case "reopen":
        if (m.status === "missing") throw new UserError("This MIS is still missing.");
        if (!body) throw new UserError("Say why it's missing again.");
        await run(ctx.env, "UPDATE missing_mis SET status = 'missing', closed_at = NULL, updated_at = ? WHERE id = ?", now, m.id);
        await log(ctx.env, "mis", m.id, me.id, "missing again", body);
        break;
      default:
        throw new UserError("Unknown update.");
    }
    return null;
  },
};

const sideOfOr = (t: TicketRow | null, teams: TicketTeam[], me: Person) => (t ? (sideOf(t, teams, me) ?? "handler") : "handler");

async function linkTicket(env: Env, me: Person, teams: TicketTeam[], ticketId: string, i: IncidentRow) {
  const t = await getTicket(env, ticketId);
  if (!t || !canView(t, me, teams)) throw new UserError("Ticket not found.");
  const side = sideOf(t, teams, me);
  if (side === null && !me.super_admin) throw new UserError("Only the two teams on this ticket can link it to an incident.");
  if (t.status !== "open" && t.status !== "resolved") throw new UserError("Only an open ticket can be linked to an incident.");
  if (!liveIncident(i)) throw new UserError(`${incidentNo(i.number)} is no longer open.`);
  if (t.incident_id === i.id) return;
  await run(env, "UPDATE tickets SET incident_id = ? WHERE id = ?", i.id, t.id);
  await addMessage(env, t.id, me.id, side ?? "handler", "note", `Linked to incident ${incidentNo(i.number)}: ${i.affects}: ${i.title}.${i.workaround ? ` Workaround: ${i.workaround}` : ""}`);
  await log(env, "incident", i.id, me.id, "linked", `${ticketName(t)}: ${t.subject}`);
}

/** Tickets about the same case: its LAN, plus the ticket it was added from. */
async function casesTickets(env: Env, lan: string, ticketId: string | null) {
  return all<TicketRow>(
    env,
    "SELECT * FROM tickets WHERE status <> 'deleted' AND (UPPER(TRIM(case_lan)) = ? OR id = ?) ORDER BY created_at DESC LIMIT 30",
    lanKey(lan),
    ticketId ?? "",
  );
}

// ---------- Hold rows ----------

export const HOLD_REASONS = {
  missing_mis: "Bank MIS missing or not confirmed",
  documents: "Documents pending",
  invoice: "Invoice pending, rejected or unsigned",
  recovery: "Recovery or clawback due",
  gst_tax: "GST or tax adjustment",
  kyc: "KYC, PAN or onboarding incomplete",
  mapping: "DSA, VH or bank mapping wrong",
  bank_query: "Bank query or dispute on the case",
  approval: "Waiting for internal approval",
  other: "Other",
} as const;
type HoldReason = keyof typeof HOLD_REASONS;
const HOLD_FIELD: Record<string, string> = {
  lan: "LAN", bank: "bank", dsa_code: "DSA code", dsa_name: "DSA name", amount: "amount", reason: "reason", reason_note: "reason note", evidence: "evidence",
  held_since: "on hold since", owner_id: "owner", next_action: "next action", next_action_due: "next action date",
};
const HOLD_ACTION: Record<string, string> = {
  note: "note", release_requested: "release asked for", released: "released", recovered: "recovered", cancelled: "taken off the register", reopen: "back on hold",
};
export const HOLD_STATUS = { on_hold: "On hold", release_requested: "Release asked for", released: "Released", recovered: "Recovered", cancelled: "Cancelled" } as const;

export type HoldRow = {
  id: string; number: number; lan: string; bank: string; dsa_code: string | null; dsa_name: string | null; amount: number | null; reason: string;
  reason_note: string; evidence: string; held_since: string; owner_id: string | null; next_action: string; next_action_due: string | null; status: string;
  recovery_amount: number | null; release_ref: string | null; closed_at: number | null; ticket_id: string | null; created_by: string; created_at: number; updated_at: number;
};
const HOLD_SELECT = "SELECT h.*, p.name AS owner FROM holds h LEFT JOIN people p ON p.id = h.owner_id";
export function holdView(h: HoldRow & { owner?: string | null }) {
  const open = h.status === "on_hold" || h.status === "release_requested";
  return {
    _id: h.id,
    no: holdNo(h.number),
    lan: h.lan,
    bank: h.bank,
    dsaCode: h.dsa_code,
    dsaName: h.dsa_name,
    amount: h.amount,
    reason: h.reason as HoldReason,
    reasonLabel: HOLD_REASONS[h.reason as HoldReason] ?? h.reason,
    reasonNote: h.reason_note,
    evidence: h.evidence,
    heldSince: h.held_since,
    ownerId: h.owner_id,
    owner: h.owner ?? null,
    nextAction: h.next_action,
    nextActionDue: h.next_action_due,
    nextActionLate: open && !!h.next_action_due && h.next_action_due < today(),
    status: h.status as keyof typeof HOLD_STATUS,
    statusLabel: HOLD_STATUS[h.status as keyof typeof HOLD_STATUS] ?? h.status,
    open,
    recoveryAmount: h.recovery_amount,
    releaseRef: h.release_ref,
    closedAt: h.closed_at,
    ticketId: h.ticket_id,
    // Age: days on hold, to today or to when it was cleared.
    ageDays: open ? daysSince(h.held_since) : Math.max(0, Math.floor(((h.closed_at ?? Date.now()) - Date.parse(h.held_since) + IST) / DAY)),
    updatedAt: h.updated_at,
  };
}

// ---------- Missing-MIS rows ----------

const MIS_FIELD: Record<string, string> = {
  bank: "bank", lan: "LAN", dsa_code: "DSA code", dsa_name: "DSA name", disbursed_on: "disbursed on", first_requested_on: "first asked on", bank_spoc: "bank SPOC",
  payout_impact: "payout waiting", impact_note: "impact note", owner_id: "owner",
};
export const MIS_STATUS = { missing: "Missing", received: "Received", not_needed: "Not needed" } as const;
export type MisRow = {
  id: string; number: number; bank: string; lan: string; dsa_code: string | null; dsa_name: string | null; disbursed_on: string | null; first_requested_on: string;
  bank_spoc: string; last_followup_at: number | null; followups: number; payout_impact: number | null; impact_note: string; owner_id: string | null; status: string;
  closed_at: number | null; ticket_id: string | null; created_by: string; created_at: number; updated_at: number;
};
const MIS_SELECT = "SELECT m.*, p.name AS owner FROM missing_mis m LEFT JOIN people p ON p.id = m.owner_id";
export function misView(m: MisRow & { owner?: string | null }) {
  const missing = m.status === "missing";
  return {
    _id: m.id,
    no: misNo(m.number),
    bank: m.bank,
    lan: m.lan,
    dsaCode: m.dsa_code,
    dsaName: m.dsa_name,
    disbursedOn: m.disbursed_on,
    firstRequestedOn: m.first_requested_on,
    bankSpoc: m.bank_spoc,
    lastFollowupAt: m.last_followup_at,
    followups: m.followups,
    payoutImpact: m.payout_impact,
    impactNote: m.impact_note,
    ownerId: m.owner_id,
    owner: m.owner ?? null,
    status: m.status as keyof typeof MIS_STATUS,
    statusLabel: MIS_STATUS[m.status as keyof typeof MIS_STATUS] ?? m.status,
    missing,
    closedAt: m.closed_at,
    ticketId: m.ticket_id,
    // Days since it was first asked of the bank; since disbursement too, when known.
    ageDays: daysSince(m.first_requested_on),
    sinceDisbursal: m.disbursed_on ? daysSince(m.disbursed_on) : null,
    stale: missing && Date.now() - (m.last_followup_at ?? m.created_at) > 3 * DAY,
  };
}

/** For the sheet: every hold and Missing-MIS entry, one row each. Times are ms since epoch. */
export async function registersForSheet(env: Env) {
  const holds = await all<HoldRow & { owner: string | null; creator: string | null; ticket_number: number | null }>(
    env,
    `SELECT h.*, p.name AS owner, c.name AS creator, t.number AS ticket_number FROM holds h
     LEFT JOIN people p ON p.id = h.owner_id LEFT JOIN people c ON c.id = h.created_by LEFT JOIN tickets t ON t.id = h.ticket_id ORDER BY h.number`,
  );
  const mis = await all<MisRow & { owner: string | null; creator: string | null; ticket_number: number | null }>(
    env,
    `SELECT m.*, p.name AS owner, c.name AS creator, t.number AS ticket_number FROM missing_mis m
     LEFT JOIN people p ON p.id = m.owner_id LEFT JOIN people c ON c.id = m.created_by LEFT JOIN tickets t ON t.id = m.ticket_id ORDER BY m.number`,
  );
  return {
    holds: holds.map((h) => {
      const v = holdView(h);
      return {
        holdId: v.no, lan: h.lan, bank: h.bank, dsaCode: h.dsa_code, dsaName: h.dsa_name, amount: h.amount, reason: v.reasonLabel, reasonNote: h.reason_note,
        evidence: h.evidence, heldSince: h.held_since, ageDays: v.ageDays, owner: h.owner, nextAction: h.next_action, nextActionDue: h.next_action_due,
        status: v.statusLabel, releaseRef: h.release_ref, recoveryAmount: h.recovery_amount, closedAt: h.closed_at,
        ticket: h.ticket_number === null ? null : ticketName({ number: h.ticket_number }), addedBy: h.creator, addedAt: h.created_at, updatedAt: h.updated_at,
      };
    }),
    mis: mis.map((m) => {
      const v = misView(m);
      return {
        misId: v.no, bank: m.bank, lan: m.lan, dsaCode: m.dsa_code, dsaName: m.dsa_name, disbursedOn: m.disbursed_on, firstRequestedOn: m.first_requested_on,
        ageDays: v.ageDays, bankSpoc: m.bank_spoc, lastFollowupAt: m.last_followup_at, followups: m.followups, payoutImpact: m.payout_impact,
        impactNote: m.impact_note, owner: m.owner, status: v.statusLabel, closedAt: m.closed_at,
        ticket: m.ticket_number === null ? null : ticketName({ number: m.ticket_number }), addedBy: m.creator, addedAt: m.created_at, updatedAt: m.updated_at,
      };
    }),
  };
}
