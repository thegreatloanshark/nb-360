/**
 * The Reports tab: ticket volumes, time to close and ratings for one week or month, grouped by team,
 * issue family, query type, VH, bank and team pair, plus the trend over recent periods. Each person sees
 * only what reportScope allows (everything, their verticals or teams, or City Ops' Location(s)).
 * Deleted tickets and duplicates (merged or linked as the same case) are left out, so a case counts once.
 */
import { type Ctx, type TicketRow, UserError, all, inLocations, reportScope, requireTicketUser } from "./api";
import { TEAM_LABEL, categoryLabel, familyName, type TicketTeam } from "../src/nb360/ticketRules";
import { bankKey, weekStart } from "./routing";
import { mapsFor } from "./reportMaps";

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;

type Period = "week" | "month";

/** The start of the IST calendar month containing ms. */
function monthStart(ms: number) {
  const d = new Date(ms + IST);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST;
}
const startOf = (p: Period, ms: number) => (p === "week" ? weekStart(ms) : monthStart(ms));
function nextStart(p: Period, start: number) {
  if (p === "week") return start + 7 * DAY;
  const d = new Date(start + IST);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - IST;
}
const label = (p: Period, start: number) => {
  const d = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms + IST).toLocaleDateString("en-IN", { timeZone: "UTC", ...o });
  return p === "month" ? d(start, { month: "long", year: "numeric" }) : `${d(start, { day: "numeric", month: "short" })} – ${d(start + 6 * DAY, { day: "numeric", month: "short" })}`;
};

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

type Row = {
  key: string;
  label: string;
  raised: number;
  closed: number;
  open: number;
  overdue: number;
  avgCloseHours: number | null;
  avgTat: number | null;
  avgQuality: number | null;
  lowRatings: number;
};

/** Figures for one group: raised and closed within the period; open and overdue as of now. */
function figures(key: string, labelText: string, rows: TicketRow[], from: number, to: number, now: number): Row {
  const closed = rows.filter((t) => t.status === "closed" && t.closed_at !== null && t.closed_at >= from && t.closed_at < to);
  const rated = closed.filter((t) => t.rating_tat !== null);
  const live = rows.filter((t) => t.status === "open" || t.status === "resolved");
  return {
    key,
    label: labelText,
    raised: rows.filter((t) => t.created_at >= from && t.created_at < to).length,
    closed: closed.length,
    open: live.length,
    overdue: live.filter((t) => t.status === "open" && now > t.deadline).length,
    avgCloseHours: avg(closed.map((t) => (t.closed_at! - t.created_at) / 3_600_000)),
    avgTat: avg(rated.map((t) => t.rating_tat!)),
    avgQuality: avg(rated.map((t) => t.rating_quality ?? 0)),
    lowRatings: rated.filter((t) => Math.min(t.rating_tat!, t.rating_quality ?? 5) <= 2).length,
  };
}

/** One row per group, busiest first; groups with nothing in the period and nothing open are left out. */
function grouped(rows: TicketRow[], keyOf: (t: TicketRow) => string | null, labelOf: (k: string, t: TicketRow) => string, from: number, to: number, now: number) {
  const groups = new Map<string, { label: string; rows: TicketRow[] }>();
  for (const t of rows) {
    const k = keyOf(t);
    if (k === null) continue;
    const g = groups.get(k) ?? { label: labelOf(k, t), rows: [] };
    g.rows.push(t);
    groups.set(k, g);
  }
  return [...groups.entries()]
    .map(([k, g]) => figures(k, g.label, g.rows, from, to, now))
    .filter((r) => r.raised || r.closed || r.open)
    .sort((a, b) => b.raised + b.open - (a.raised + a.open) || a.label.localeCompare(b.label));
}

const teamName = (t: TicketTeam) => (t === "dsa" ? "DSA (via VH)" : TEAM_LABEL[t] ?? t);

export const reportHandlers = {
  "reports.get": async (ctx: Ctx, a: { period?: Period; start?: number }) => {
    const { me } = await requireTicketUser(ctx);
    const scope = reportScope(me);
    if (!scope) throw new UserError("Reports are for team admins, Leadership, City Ops, Program Management, BFA and super admins.");
    const period: Period = a?.period === "month" ? "month" : "week";
    const now = Date.now();
    const current = startOf(period, now);
    const from = typeof a?.start === "number" && Number.isFinite(a.start) ? Math.min(startOf(period, a.start), current) : current;
    const to = nextStart(period, from);

    const everything = await all<TicketRow>(
      ctx.env,
      "SELECT * FROM tickets WHERE status <> 'deleted' AND merged_into IS NULL AND duplicate_of IS NULL",
    );
    const rows = everything.filter((t) =>
      "all" in scope ? true : "teams" in scope ? scope.teams.includes(t.to_team) || scope.teams.includes(t.from_team) : inLocations(t, scope.places),
    );
    const vhNames = new Map(
      (await all<{ dsa_code: string; name: string }>(ctx.env, "SELECT dsa_code, name FROM vhs")).map((v) => [v.dsa_code, v.name]),
    );

    // The periods to choose from: the current one and the eleven before it.
    const periods: { start: number; label: string }[] = [];
    for (let s = current, i = 0; i < 12; i++) {
      periods.push({ start: s, label: label(period, s) });
      s = startOf(period, s - 1);
    }
    // The trend: raised, closed and ratings for the eight periods up to the chosen one, oldest first.
    const trend: (Row & { start: number })[] = [];
    for (let s = from, i = 0; i < 8; i++) {
      trend.unshift({ ...figures(String(s), label(period, s), rows, s, nextStart(period, s), now), start: s });
      s = startOf(period, s - 1);
    }

    return {
      scope: "all" in scope ? "Every ticket" : "teams" in scope ? `Tickets to or from ${scope.teams.map(teamName).join(", ")}` : scope.places.length ? `Tickets in ${scope.places.join(", ")}` : "No Location is set for you in the NB360 sheet yet",
      period,
      start: from,
      label: label(period, from),
      current: from === current,
      periods,
      totals: figures("all", "All tickets", rows, from, to, now),
      byTeam: grouped(rows, (t) => t.to_team, (k) => teamName(k as TicketTeam), from, to, now),
      byFamily: grouped(rows, (t) => t.family ?? "none", (k) => (k === "none" ? "No family" : familyName(k) || k), from, to, now),
      byQueryType: grouped(
        rows,
        (t) => `${t.from_team}|${t.to_team}|${t.category}`,
        (_k, t) => `${categoryLabel(t.from_team, t.to_team, t.category)} (${teamName(t.from_team)} → ${teamName(t.to_team)})`,
        from,
        to,
        now,
      ),
      byVh: grouped(rows, (t) => t.vh_code, (k) => vhNames.get(k) ?? k, from, to, now),
      byBank: grouped(rows, (t) => (t.case_bank?.trim() ? bankKey(t.case_bank) : null), (_k, t) => t.case_bank!.trim().replace(/\s+/g, " "), from, to, now),
      // Who raises to whom: the live interaction map, as a table.
      between: grouped(rows, (t) => `${t.from_team}>${t.to_team}`, (_k, t) => `${teamName(t.from_team)} → ${teamName(t.to_team)}`, from, to, now),
      byLocation: "places" in scope ? [] : grouped(rows, (t) => (t.location ? t.location.split(",")[0].trim().toLowerCase() : null), (_k, t) => t.location!.split(",")[0].trim(), from, to, now),
      trend,
      maps: await mapsFor(ctx.env, rows, from, to, now),
    };
  },
};
