/**
 * Live interaction maps for the Reports tab, drawn from NB 360's own tickets and incidents (never WhatsApp):
 * - flow: who raised to whom in the period, and how many of those were pass-ons from another ticket;
 * - time lost: average elapsed time in each stage, by answering team, for tickets that moved in the period;
 * - ageing: open tickets now, by issue family and age, with the case's own age beside the ticket's;
 * - incidents: each outage active in the period, with its start, workaround and restore, and its linked tickets;
 * - accountability: per answering team, what it holds, its L2 and L3 escalations, reopens and low ratings.
 * The rows come in already scoped to what the person may see (see reportScope), duplicates and deleted left out.
 */
import { type Env, type TicketRow, all } from "./api";
import { ANSWERING, TEAM_LABEL, familyName, type TicketTeam } from "../src/nb360/ticketRules";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IST = 5.5 * HOUR;

const teamName = (t: TicketTeam) => (t === "dsa" ? "DSA (via VH)" : TEAM_LABEL[t] ?? t);
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const inPeriod = (ms: number | null, from: number, to: number) => ms !== null && ms >= from && ms < to;

/** Age buckets for open tickets, in days since they were raised. */
const AGES = [
  { key: "0-2", label: "Under 3 days", max: 3 },
  { key: "3-7", label: "3–7 days", max: 8 },
  { key: "8-14", label: "8–14 days", max: 15 },
  { key: "15-30", label: "15–30 days", max: 31 },
  { key: "31+", label: "Over 30 days", max: Infinity },
] as const;

/** Days since a case's own date (YYYY-MM-DD, IST), or null when the ticket has none. */
function caseAgeDays(caseDate: string | null, now: number) {
  if (!caseDate || !/^\d{4}-\d{2}-\d{2}$/.test(caseDate)) return null;
  const [y, m, d] = caseDate.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d) - IST;
  return start <= now ? Math.floor((now - start) / DAY) : null;
}

type Incident = {
  id: string; number: number; title: string; affects: string; kind: string; status: string; owner_team: TicketTeam;
  started_at: number; workaround_at: number | null; restored_at: number | null; verified_at: number | null;
};

export async function mapsFor(env: Env, rows: TicketRow[], from: number, to: number, now: number) {
  // ---- flow: tickets raised in the period, by pair of teams ----
  const flowMap = new Map<string, { from: TicketTeam; to: TicketTeam; count: number; passOns: number; open: number }>();
  for (const t of rows) {
    if (!inPeriod(t.created_at, from, to)) continue;
    const k = `${t.from_team}>${t.to_team}`;
    const e = flowMap.get(k) ?? { from: t.from_team, to: t.to_team, count: 0, passOns: 0, open: 0 };
    e.count++;
    if (t.parent_id) e.passOns++;
    if (t.status === "open" || t.status === "resolved") e.open++;
    flowMap.set(k, e);
  }
  const flow = [...flowMap.values()].sort((a, b) => b.count - a.count);
  const teamsInFlow = [...new Set(flow.flatMap((f) => [f.from, f.to]))];
  const order: TicketTeam[] = ["dsa", "city_ops", "crm", "payouts", "banking_alliance", "collections", "bfa", "program_management"];
  const nodes = order.filter((t) => teamsInFlow.includes(t)).map((t) => ({
    team: t,
    label: teamName(t),
    raised: flow.filter((f) => f.from === t).reduce((n, f) => n + f.count, 0),
    received: flow.filter((f) => f.to === t).reduce((n, f) => n + f.count, 0),
  }));

  // ---- time lost: tickets that were open at some point in the period, by answering team ----
  type Stage = "toAck" | "withTeam" | "external" | "toClose";
  const stages: { key: Stage; label: string; note: string }[] = [
    { key: "toAck", label: "Waiting to be picked up", note: "Raised until the team acknowledged it" },
    { key: "withTeam", label: "With the team", note: "Acknowledged until marked resolved" },
    { key: "external", label: "Waiting on a bank or vendor (L4)", note: "Marked L4 until resolved; part of the time with the team" },
    { key: "toClose", label: "Resolved, not yet closed", note: "Resolved until the raiser closed it" },
  ];
  const timeLost = ANSWERING.map((team) => {
    const mine = rows.filter((t) => t.to_team === team && t.created_at < to && (t.closed_at === null || t.closed_at >= from));
    const span = (a: number | null, b: number | null) => (a === null ? null : Math.max(0, (b ?? Math.min(now, to)) - a) / HOUR);
    const pick = (f: (t: TicketRow) => number | null) => avg(mine.map(f).filter((h): h is number => h !== null));
    const end = (t: TicketRow) => t.resolved_at ?? t.closed_at;
    return {
      team,
      label: teamName(team),
      tickets: mine.length,
      hours: {
        // Never acknowledged: it waited until it was resolved or closed, or is still waiting now.
        toAck: pick((t) => span(t.created_at, t.acknowledged_at ?? end(t))),
        withTeam: pick((t) => span(t.acknowledged_at, end(t))),
        external: pick((t) => (t.external_wait_at !== null ? span(t.external_wait_at, end(t)) : null)),
        toClose: pick((t) => (t.resolved_at !== null ? span(t.resolved_at, t.closed_at) : null)),
      } as Record<Stage, number | null>,
    };
  }).filter((r) => r.tickets > 0);

  // ---- ageing: open tickets now, by family and age ----
  const open = rows.filter((t) => t.status === "open" || t.status === "resolved");
  const famMap = new Map<string, { family: string; label: string; counts: number[]; oldestDays: number; caseAges: number[] }>();
  for (const t of open) {
    const k = t.family ?? "none";
    const e = famMap.get(k) ?? { family: k, label: k === "none" ? "No family" : familyName(k) || k, counts: AGES.map(() => 0), oldestDays: 0, caseAges: [] };
    const days = Math.floor((now - t.created_at) / DAY);
    e.counts[AGES.findIndex((a) => days < a.max)]++;
    e.oldestDays = Math.max(e.oldestDays, days);
    const c = caseAgeDays(t.case_date, now);
    if (c !== null) e.caseAges.push(c);
    famMap.set(k, e);
  }
  const ageing = [...famMap.values()]
    .map((e) => ({ family: e.family, label: e.label, counts: e.counts, total: e.counts.reduce((a, b) => a + b, 0), oldestDays: e.oldestDays, avgCaseAgeDays: avg(e.caseAges) }))
    .sort((a, b) => a.family.localeCompare(b.family));

  // ---- incidents active in the period ----
  const incs = await all<Incident>(
    env,
    "SELECT id, number, title, affects, kind, status, owner_team, started_at, workaround_at, restored_at, verified_at FROM incidents WHERE started_at < ? AND (restored_at IS NULL OR restored_at >= ?) ORDER BY started_at",
    to,
    from,
  );
  const visible = new Set(rows.map((t) => t.id));
  const linked = incs.length
    ? await all<{ incident_id: string; id: string; status: string }>(env, `SELECT incident_id, id, status FROM tickets WHERE incident_id IN (${incs.map(() => "?").join(",")}) AND status <> 'deleted'`, ...incs.map((i) => i.id))
    : [];
  const incidents = incs.map((i) => {
    const mine = linked.filter((l) => l.incident_id === i.id);
    return {
      id: i.id,
      ref: `INC${String(i.number).padStart(6, "0")}`,
      title: i.title,
      affects: i.affects,
      status: i.status,
      owner: teamName(i.owner_team),
      startedAt: i.started_at,
      workaroundAt: i.workaround_at,
      restoredAt: i.restored_at,
      verifiedAt: i.verified_at,
      tickets: mine.length,
      ticketsOpen: mine.filter((l) => l.status === "open" || l.status === "resolved").length,
      ticketsYouSee: mine.filter((l) => visible.has(l.id)).length,
    };
  });

  // ---- accountability, per answering team ----
  const accountability = ANSWERING.map((team) => {
    const mine = rows.filter((t) => t.to_team === team);
    const live = mine.filter((t) => t.status === "open" || t.status === "resolved");
    const rated = mine.filter((t) => t.status === "closed" && inPeriod(t.closed_at, from, to) && t.rating_tat !== null);
    return {
      team,
      label: teamName(team),
      openNow: live.length,
      unassigned: live.filter((t) => t.status === "open" && !t.assignee_id).length,
      overdue: live.filter((t) => t.status === "open" && now > t.deadline).length,
      l2: mine.filter((t) => inPeriod(t.l2_at, from, to)).length,
      l3: mine.filter((t) => inPeriod(t.l3_at, from, to)).length,
      l4Now: live.filter((t) => t.external_wait_at !== null).length,
      reopened: mine.filter((t) => inPeriod(t.reopened_at, from, to)).length,
      lowRatings: rated.filter((t) => Math.min(t.rating_tat!, t.rating_quality ?? 5) <= 2).length,
      closed: mine.filter((t) => t.status === "closed" && inPeriod(t.closed_at, from, to)).length,
    };
  }).filter((r) => r.openNow || r.l2 || r.l3 || r.reopened || r.lowRatings || r.closed);

  return { flow, nodes, stages, timeLost, ages: AGES.map((a) => ({ key: a.key, label: a.label })), ageing, incidents, accountability };
}
