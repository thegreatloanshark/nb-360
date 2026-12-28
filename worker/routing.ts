/**
 * Phase 2b: how a new ticket reaches a person on the answering team, away status, the team's saved replies,
 * and the alerts that watch for work nobody has picked up, low ratings and the Monday summary.
 *
 * Each answering team's admin picks the routing rule on the Routing screen:
 *  - manual: the ticket waits in the team's queue and anyone on the team (or the admin) picks it up;
 *  - bank:   by the ticket's bank;
 *  - raiser: by the person who raised it (e.g. Payouts by CRM person);
 *  - vh:     by the DSA's VH (CRM's VH-to-person mapping).
 * No rule for the key, or the mapped person away, puts it in the admin's queue and tells the admin.
 */
import {
  ANSWERING,
  ROUTES,
  TEAM_LABEL,
  teamsOfRole,
  ticketName,
  type TicketTeam,
} from "../src/nb360/ticketRules";
import {
  addMessage,
  all,
  DSA_PERSON,
  isAdminOf,
  leadershipAdmins,
  link,
  newId,
  notify,
  one,
  requireTicketUser,
  run,
  teamAdmins,
  teamMembers,
  UserError,
  type Ctx,
  type Env,
  type Person,
  type TicketRow,
} from "./api";
import { audit, calendarFor, loadSettings } from "./settings";
import { addWorkingHours, nextOpen } from "./workTime";

export const MODES = ["manual", "bank", "raiser", "vh"] as const;
export type Mode = (typeof MODES)[number];
export const MODE_LABEL: Record<Mode, string> = {
  manual: "By hand, from the team's queue",
  bank: "By bank",
  raiser: "By the person who raised it",
  vh: "By the DSA's VH",
};
type Routing = { team: TicketTeam; mode: Mode; rules: Record<string, string> };

/** Hours a ticket may sit unassigned before its team's admins are told (working hours). */
export const UNASSIGNED_AFTER_HOURS = 4;
/** A close with either rating at or below this tells the answering team's admins. */
export const LOW_RATING = 2;

const str = (v: unknown) => (typeof v === "string" ? v : "");
/** Banks are typed by hand: "HDFC Bank", "hdfc bank " and "HDFC  BANK" are one key. */
export const bankKey = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export async function getRouting(env: Env, team: TicketTeam): Promise<Routing> {
  const r = await one<{ mode: string; rules: string }>(env, "SELECT mode, rules FROM routing WHERE team = ?", team);
  let rules: Record<string, string> = {};
  try {
    rules = r ? JSON.parse(r.rules) : {};
  } catch {}
  const mode = (MODES as readonly string[]).includes(r?.mode ?? "") ? (r!.mode as Mode) : "manual";
  return { team, mode, rules };
}

/** The ticket's key under a routing mode, and how to name it in a note. */
function keyOf(t: TicketRow, mode: Mode): { key: string | null; what: string } {
  if (mode === "bank") return { key: bankKey(t.case_bank) || null, what: t.case_bank ? `bank ${t.case_bank.trim()}` : "no bank on the ticket" };
  if (mode === "raiser") return { key: t.raised_by === DSA_PERSON ? null : t.raised_by, what: "who raised it" };
  if (mode === "vh") return { key: t.vh_code, what: t.vh_code ? "the DSA's VH" : "no VH on the ticket" };
  return { key: null, what: "" };
}

/**
 * Called once for every new ticket to an answering team, right after it is saved: assigns it by the team's rule,
 * or leaves it in the queue, and tells the right people. `title` is the notice's text.
 */
export async function routeNew(env: Env, ticketId: string, title: string, skip: string[] = []) {
  const t = await one<TicketRow>(env, "SELECT * FROM tickets WHERE id = ?", ticketId);
  if (!t || !(ANSWERING as string[]).includes(t.to_team)) return;
  const team = t.to_team;
  const r = await getRouting(env, team);
  const members = await teamMembers(env, team);
  if (r.mode === "manual") {
    await run(env, "UPDATE tickets SET routed = 'queue' WHERE id = ?", t.id);
    await notify(env, members.filter((p) => !skip.includes(p)), { kind: "ticket.new", title, link: link(t.id) });
    return;
  }
  const { key, what } = keyOf(t, r.mode);
  const pid = key ? r.rules[key] : undefined;
  const person = pid && members.includes(pid) ? await one<Person>(env, "SELECT * FROM people WHERE id = ? AND active = 1", pid) : null;
  if (person && !person.away) {
    await run(env, "UPDATE tickets SET assignee_id = ?, routed = ? WHERE id = ?", person.id, `rule:${r.mode}`, t.id);
    await addMessage(env, t.id, DSA_PERSON, "handler", "assigned", `Routed to ${person.name} (${MODE_LABEL[r.mode].toLowerCase()}).`);
    await notify(env, [person.id], { kind: "ticket.new", title: `${title} (routed to you)`, link: link(t.id) });
    return;
  }
  // The admin's queue: say why, so the admin can add a rule or reassign.
  const why = person?.away ? `${person.name} is away` : pid ? "the person it maps to is no longer on the team" : `no routing rule for ${what}`;
  await run(env, "UPDATE tickets SET routed = ? WHERE id = ?", `queue:${person?.away ? "away" : "no_rule"}`, t.id);
  await addMessage(env, t.id, DSA_PERSON, "handler", "assigned", `In ${TEAM_LABEL[team]}'s queue: ${why}.`);
  const admins = await teamAdmins(env, team);
  await notify(env, (admins.length ? admins : members).filter((p) => !skip.includes(p)), {
    kind: "ticket.queue",
    title: `In your queue (${why}): ${title}`,
    link: link(t.id),
  });
}

/** Teams this person runs routing for: their verticals' answering teams; every answering team for a super admin. */
export const adminTeamsOf = (p: Person): TicketTeam[] => ANSWERING.filter((t) => isAdminOf(p, t));

async function requireTeamAdmin(ctx: Ctx, team: unknown) {
  const { me, teams } = await requireTicketUser(ctx);
  if (!(ANSWERING as unknown[]).includes(team)) throw new UserError("Choose a team.");
  if (!isAdminOf(me, team as TicketTeam)) throw new UserError(`Only the ${TEAM_LABEL[team as TicketTeam]} admins can do this.`);
  return { me, teams, team: team as TicketTeam };
}

/** The keys a team's admin can map, with labels, for each mode. */
async function keysFor(env: Env, team: TicketTeam, rules: Record<string, string>) {
  const banks = await all<{ bank: string; n: number }>(
    env,
    "SELECT TRIM(case_bank) AS bank, COUNT(*) AS n FROM tickets WHERE case_bank IS NOT NULL AND TRIM(case_bank) <> '' GROUP BY LOWER(TRIM(case_bank)) ORDER BY n DESC LIMIT 200",
  );
  const bank = new Map<string, string>();
  for (const b of banks) bank.set(bankKey(b.bank), b.bank.trim());
  const vhs = await all<{ dsa_code: string; name: string }>(env, "SELECT dsa_code, name FROM vhs WHERE active = 1 ORDER BY name");
  const raisingTeams = (Object.keys(ROUTES) as TicketTeam[]).filter((from) => from !== "dsa" && ROUTES[from].includes(team));
  const people = await all<Person>(env, "SELECT * FROM people WHERE active = 1 ORDER BY name");
  const raisers = people.filter((p) => p.id !== DSA_PERSON && (p.super_admin || teamsOfRole(p.role).some((t) => raisingTeams.includes(t))));
  return {
    // A bank saved in a rule but not on any ticket yet still shows.
    bank: [...new Set([...bank.keys(), ...Object.keys(rules)])].filter((k) => bank.has(k) || /[a-z]/.test(k)).map((k) => ({ key: k, label: bank.get(k) ?? k })),
    vh: vhs.map((v) => ({ key: v.dsa_code, label: v.name })),
    raiser: raisers.map((p) => ({ key: p.id, label: `${p.name} (${TEAM_LABEL[teamsOfRole(p.role)[0] as TicketTeam] ?? "Super admin"})` })),
  };
}

const awayCanSet = (me: Person, target: Person) => me.id === target.id || teamsOfRole(target.role).some((t) => isAdminOf(me, t));

export const routingHandlers = {
  /** The Routing screen for one team: its rule, mappings, people (with away status) and saved replies. */
  "routing.get": async (ctx: Ctx, a: { team: TicketTeam }) => {
    const { me, team } = await requireTeamAdmin(ctx, a?.team);
    const r = await getRouting(ctx.env, team);
    const ids = await teamMembers(ctx.env, team);
    const people = ids.length
      ? await all<Person & { open_count: number }>(
          ctx.env,
          `SELECT p.*, (SELECT COUNT(*) FROM tickets t WHERE t.assignee_id = p.id AND t.status = 'open') AS open_count
           FROM people p WHERE p.id IN (${ids.map(() => "?").join(",")}) ORDER BY p.name`,
          ...ids,
        )
      : [];
    const queue = await one<{ n: number }>(ctx.env, "SELECT COUNT(*) AS n FROM tickets WHERE to_team = ? AND status = 'open' AND assignee_id IS NULL", team);
    return {
      team,
      teams: adminTeamsOf(me).map((t) => ({ key: t, label: TEAM_LABEL[t] })),
      mode: r.mode,
      rules: r.rules,
      modes: MODES.map((m) => ({ key: m, label: MODE_LABEL[m] })),
      keys: await keysFor(ctx.env, team, r.rules),
      people: people.map((p) => ({ _id: p.id, name: p.name, away: !!p.away, awayNote: p.away_note, awaySince: p.away_since, open: p.open_count })),
      queue: queue?.n ?? 0,
    };
  },

  /** Saves a team's rule and mappings. Every mapping must point at someone on the team. */
  "routing.save": async (ctx: Ctx, a: { team: TicketTeam; mode: Mode; rules: Record<string, string>; reason?: string }) => {
    const { me, team } = await requireTeamAdmin(ctx, a?.team);
    if (!(MODES as readonly string[]).includes(a.mode)) throw new UserError("Choose how tickets are routed.");
    const members = new Set(await teamMembers(ctx.env, team));
    const rules: Record<string, string> = {};
    for (const [k, v] of Object.entries(a.rules && typeof a.rules === "object" ? a.rules : {})) {
      const key = a.mode === "bank" ? bankKey(k) : k.trim();
      if (!key || !v) continue;
      if (!members.has(v)) throw new UserError(`Map every rule to someone in ${TEAM_LABEL[team]}.`);
      rules[key] = v;
    }
    if (Object.keys(rules).length > 500) throw new UserError("That's too many rules (500 at most).");
    const old = await getRouting(ctx.env, team);
    const next = { mode: a.mode, rules };
    if (JSON.stringify({ mode: old.mode, rules: old.rules }) === JSON.stringify(next)) return { changed: false };
    await run(
      ctx.env,
      `INSERT INTO routing (team, mode, rules, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(team) DO UPDATE SET mode = excluded.mode, rules = excluded.rules, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      team,
      a.mode,
      JSON.stringify(rules),
      Date.now(),
      me.id,
    );
    await audit(ctx.env, {
      actor: me,
      action: "routing.change",
      target: `${TEAM_LABEL[team]} routing`,
      old: JSON.stringify({ mode: old.mode, rules: old.rules }),
      new: JSON.stringify(next),
      note: str(a.reason).trim() || null,
    });
    return { changed: true };
  },

  /** Marks someone away or back: themselves, or anyone on a team they administer. */
  "people.setAway": async (ctx: Ctx, a: { personId?: string; away: boolean; note?: string }) => {
    const { me } = await requireTicketUser(ctx);
    const target = a?.personId ? await one<Person>(ctx.env, "SELECT * FROM people WHERE id = ? AND active = 1", a.personId) : me;
    if (!target) throw new UserError("Person not found.");
    if (!awayCanSet(me, target)) throw new UserError("You can mark only yourself, or people on teams you administer, as away.");
    const away = !!a.away;
    const note = away ? str(a.note).trim().slice(0, 120) || null : null;
    if (!!target.away === away && (target.away_note ?? null) === note) return null;
    await run(ctx.env, "UPDATE people SET away = ?, away_note = ?, away_since = ? WHERE id = ?", away ? 1 : 0, note, away ? Date.now() : null, target.id);
    await audit(ctx.env, {
      actor: me,
      action: "person.away",
      target: target.name,
      old: target.away ? `Away${target.away_note ? `: ${target.away_note}` : ""}` : "Available",
      new: away ? `Away${note ? `: ${note}` : ""}` : "Available",
    });
    if (target.id !== me.id) {
      await notify(ctx.env, [target.id], { kind: "person.away", title: away ? `${me.name} marked you away; new tickets skip you until you're back.` : `${me.name} marked you back.`, link: "#tickets" });
    }
    return null;
  },

  /** A team's saved replies: anyone on the team (or its admins, or a super admin) may use them. */
  "templates.list": async (ctx: Ctx, a: { team: TicketTeam }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const team = a?.team;
    if (!(ANSWERING as unknown[]).includes(team) && team !== ("dsa" as TicketTeam)) return { canEdit: false, rows: [] };
    if (!teams.includes(team) && !isAdminOf(me, team)) return { canEdit: false, rows: [] };
    const rows = await all<{ id: string; title: string; body: string; updated_at: number; editor: string | null }>(
      ctx.env,
      "SELECT r.id, r.title, r.body, r.updated_at, p.name AS editor FROM reply_templates r LEFT JOIN people p ON p.id = r.updated_by WHERE r.team = ? ORDER BY r.title",
      team,
    );
    return { canEdit: isAdminOf(me, team), rows: rows.map((r) => ({ _id: r.id, title: r.title, body: r.body, updatedAt: r.updated_at, editor: r.editor })) };
  },

  "templates.save": async (ctx: Ctx, a: { team: TicketTeam; id?: string; title: string; body: string }) => {
    const { me, team } = await requireTeamAdmin(ctx, a?.team);
    const title = str(a.title).trim().slice(0, 80);
    const body = str(a.body).trim().slice(0, 4000);
    if (!title || !body) throw new UserError("Give the reply a title and some text.");
    const was = a.id ? await one<{ title: string; body: string; team: string }>(ctx.env, "SELECT title, body, team FROM reply_templates WHERE id = ?", a.id) : null;
    if (a.id && (!was || was.team !== team)) throw new UserError("That saved reply is gone.");
    if (was && was.title === title && was.body === body) return a.id;
    const id = a.id ?? newId();
    await run(
      ctx.env,
      `INSERT INTO reply_templates (id, team, title, body, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      id,
      team,
      title,
      body,
      Date.now(),
      me.id,
    );
    await audit(ctx.env, { actor: me, action: "template.change", target: `${TEAM_LABEL[team]}: ${title}`, old: was ? `${was.title}\n\n${was.body}` : null, new: `${title}\n\n${body}` });
    return id;
  },

  "templates.delete": async (ctx: Ctx, a: { id: string }) => {
    const row = a?.id ? await one<{ team: TicketTeam; title: string; body: string }>(ctx.env, "SELECT team, title, body FROM reply_templates WHERE id = ?", a.id) : null;
    if (!row) return null;
    const { me, team } = await requireTeamAdmin(ctx, row.team);
    await run(ctx.env, "DELETE FROM reply_templates WHERE id = ?", a.id);
    await audit(ctx.env, { actor: me, action: "template.change", target: `${TEAM_LABEL[team]}: ${row.title}`, old: `${row.title}\n\n${row.body}`, new: "(deleted)" });
    return null;
  },
};

/** Hourly: tell the team's admins and its Leadership admins once when a ticket is still unassigned after the set working hours. */
export async function noticeUnassigned(env: Env) {
  const rows = await all<TicketRow>(
    env,
    `SELECT * FROM tickets WHERE status = 'open' AND assignee_id IS NULL AND unassigned_notified_at IS NULL AND to_team IN (${ANSWERING.map(() => "?").join(",")})`,
    ...ANSWERING,
  );
  if (!rows.length) return 0;
  const st = await loadSettings(env);
  const now = Date.now();
  let n = 0;
  for (const t of rows) {
    const at = addWorkingHours(calendarFor(st, t.to_team), t.created_at, UNASSIGNED_AFTER_HOURS);
    if (now < at) continue;
    const to = [...(await teamAdmins(env, t.to_team)), ...(await leadershipAdmins(env, t.to_team))];
    await notify(env, to, {
      kind: "ticket.unassigned",
      title: `${ticketName(t)} to ${TEAM_LABEL[t.to_team]} is still unassigned after ${UNASSIGNED_AFTER_HOURS} working hours: ${t.subject}`,
      link: link(t.id),
    });
    await run(env, "UPDATE tickets SET unassigned_notified_at = ? WHERE id = ?", now, t.id);
    n++;
  }
  return n;
}

/** On a close: a rating at or below LOW_RATING tells the answering team's admins and its Leadership admins. */
export async function noticeLowRating(env: Env, t: TicketRow, tat: number, quality: number, by: string) {
  if (!(ANSWERING as string[]).includes(t.to_team) || (tat > LOW_RATING && quality > LOW_RATING)) return;
  await notify(env, [...(await teamAdmins(env, t.to_team)), ...(await leadershipAdmins(env, t.to_team))], {
    kind: "ticket.low_rating",
    title: `Low rating on ${ticketName(t)} (${TEAM_LABEL[t.to_team]}): TAT ${tat}/5, quality ${quality}/5 from ${by}`,
    link: link(t.id),
  });
}

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;
/** Monday 00:00 India time of the week holding `ms`, as UTC ms. */
export function weekStart(ms: number) {
  const local = ms + IST;
  const day = Math.floor(local / DAY);
  const dow = (new Date(day * DAY).getUTCDay() + 6) % 7; // Monday 0
  return (day - dow) * DAY - IST;
}
const dayLabel = (ms: number) => new Date(ms + IST).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });

/**
 * Hourly: at the week's first working moment (usually Monday morning), one notice per answering team to its admins,
 * its Leadership admins and the super admins, covering the week before.
 */
export async function weeklySummary(env: Env, now = Date.now()) {
  const thisWeek = weekStart(now);
  const last = await one<{ value: number }>(env, "SELECT value FROM sync_state WHERE key = 'weekly_summary'");
  if ((last?.value ?? 0) >= thisWeek) return 0;
  const st = await loadSettings(env);
  // Wait for the first working moment of the week, so it isn't sent at night or on a holiday.
  const c = calendarFor(st, "crm");
  if (nextOpen(c, Math.max(now, thisWeek)) > now) return 0;
  const from = thisWeek - 7 * DAY;
  const span = `${dayLabel(from)}–${dayLabel(thisWeek - DAY)}`;
  let n = 0;
  for (const team of ANSWERING) {
    const raised = await one<{ n: number }>(env, "SELECT COUNT(*) AS n FROM tickets WHERE to_team = ? AND status <> 'deleted' AND merged_into IS NULL AND created_at >= ? AND created_at < ?", team, from, thisWeek);
    const closed = await one<{ n: number; tat: number | null; q: number | null; low: number }>(
      env,
      `SELECT COUNT(*) AS n, AVG(rating_tat) AS tat, AVG(rating_quality) AS q,
         SUM(CASE WHEN rating_tat <= ? OR rating_quality <= ? THEN 1 ELSE 0 END) AS low
       FROM tickets WHERE to_team = ? AND status = 'closed' AND merged_into IS NULL AND closed_at >= ? AND closed_at < ?`,
      LOW_RATING,
      LOW_RATING,
      team,
      from,
      thisWeek,
    );
    const open = await one<{ n: number; late: number; unassigned: number }>(
      env,
      `SELECT COUNT(*) AS n, SUM(CASE WHEN deadline < ? THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN assignee_id IS NULL THEN 1 ELSE 0 END) AS unassigned
       FROM tickets WHERE to_team = ? AND status IN ('open', 'resolved')`,
      now,
      team,
    );
    if (!raised?.n && !closed?.n && !open?.n) continue;
    const rating = closed?.tat == null ? "no ratings" : `ratings ${closed.tat.toFixed(1)} TAT / ${(closed.q ?? 0).toFixed(1)} quality${closed.low ? ` (${closed.low} low)` : ""}`;
    const to = [...(await teamAdmins(env, team)), ...(await leadershipAdmins(env, team))];
    await notify(env, to, {
      kind: "summary.weekly",
      title: `Weekly summary, ${TEAM_LABEL[team]} (${span}): ${raised?.n ?? 0} raised, ${closed?.n ?? 0} closed, ${rating}. Now ${open?.n ?? 0} open, ${open?.late ?? 0} overdue, ${open?.unassigned ?? 0} unassigned.`,
      link: "#tickets",
    });
    n++;
  }
  await run(env, "INSERT INTO sync_state (key, value) VALUES ('weekly_summary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", thisWeek);
  return n;
}

