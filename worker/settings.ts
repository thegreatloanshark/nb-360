/**
 * Backend settings (D1 `settings` table) and the audit log of administrative actions.
 * Working hours, the DSA cut-off and holidays have no values in code: super admins set them on the Settings screen.
 * Priority targets and deadline minimums fall back to the defaults below until a super admin changes them.
 */
import { all, newId, one, requireAuditViewer, requireSuperAdmin, run, UserError, type Ctx, type Env, type Person } from "./api";
import { calendar, toMinutes, type Calendar, type Holiday, type Hours, type Target } from "./workTime";
import { TEAM_CATEGORIES, categoriesFor, type Priority, type TicketTeam } from "../src/nb360/ticketRules";

export type WorkHours = { standard: Hours | null; branding: Hours | null };
export type DsaTargets = { cutoff: string | null; sameDay: string[]; otherDays: number };
export type PriorityTargets = Record<Priority, { ack: Target; first: Target }>;

export type Settings = {
  hours: WorkHours;
  holidays: Record<string, Holiday[]>;
  dsa: DsaTargets;
  priorities: PriorityTargets;
  minimums: Record<string, number>;
};

const PRIORITY_KEYS: Priority[] = ["P0", "P1", "P2", "P3"];
export const DEFAULT_PRIORITIES: PriorityTargets = {
  P0: { ack: { n: 1, unit: "hours" }, first: { n: 4, unit: "hours" } },
  P1: { ack: { n: 4, unit: "hours" }, first: { n: 1, unit: "days" } },
  P2: { ack: { n: 1, unit: "days" }, first: { n: 2, unit: "days" } },
  P3: { ack: { n: 2, unit: "days" }, first: { n: 5, unit: "days" } },
};
const DEFAULT_DSA: DsaTargets = { cutoff: null, sameDay: ["payout_status", "case_status"], otherDays: 2 };
/** "team:category" → working days, from the query types' own minimums. */
export function defaultMinimums(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [team, cats] of Object.entries(TEAM_CATEGORIES)) for (const c of cats ?? []) out[`${team}:${c.key}`] = c.minDays ?? 0;
  return out;
}

const KEYS = ["work_hours", "holidays", "dsa_targets", "priority_targets", "deadline_minimums"] as const;
type Key = (typeof KEYS)[number];

async function raw(env: Env): Promise<Partial<Record<Key | "holidays_legacy", unknown>>> {
  const rows = await all<{ key: string; value: string }>(env, "SELECT key, value FROM settings");
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try {
      out[r.key] = JSON.parse(r.value);
    } catch {}
  }
  return out;
}

export async function loadSettings(env: Env): Promise<Settings> {
  const r = await raw(env);
  const hours = (r.work_hours ?? {}) as Partial<WorkHours>;
  // Phase 2a stored a plain list of dates; read it as fixed holidays.
  const hol = Array.isArray(r.holidays)
    ? { legacy: (r.holidays as string[]).filter((d) => typeof d === "string").map((date) => ({ date, name: "Holiday", type: "holiday" as const })) }
    : ((r.holidays ?? {}) as Record<string, Holiday[]>);
  const pr = (r.priority_targets ?? {}) as Partial<PriorityTargets>;
  return {
    hours: { standard: hours.standard ?? null, branding: hours.branding ?? null },
    holidays: hol,
    dsa: { ...DEFAULT_DSA, ...((r.dsa_targets ?? {}) as Partial<DsaTargets>) },
    priorities: Object.fromEntries(PRIORITY_KEYS.map((k) => [k, pr[k] ?? DEFAULT_PRIORITIES[k]])) as PriorityTargets,
    minimums: { ...defaultMinimums(), ...((r.deadline_minimums ?? {}) as Record<string, number>) },
  };
}

/** The clock a team's targets run on. Holidays stop it for every team. */
export function calendarFor(s: Settings, team: TicketTeam | "branding"): Calendar {
  const all = Object.values(s.holidays).flat();
  return calendar(team === "branding" ? (s.hours.branding ?? s.hours.standard) : s.hours.standard, all);
}
export const minimumDays = (s: Settings, team: TicketTeam, category: string) => s.minimums[`${team}:${category}`] ?? 0;

// ---------- Validation ----------

function hoursOk(h: unknown, label: string): Hours | null {
  if (h === null) return null;
  const x = h as Hours;
  const days = Array.isArray(x?.days) ? [...new Set(x.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
  const open = toMinutes(x?.open);
  const close = toMinutes(x?.close);
  if (!days.length) throw new UserError(`${label}: choose at least one working day.`);
  if (open === null || close === null || open >= close) throw new UserError(`${label}: the opening time must be before the closing time.`);
  const out: Hours = { days, open: x.open.trim(), close: x.close.trim() };
  if (x.lateAfter) {
    const late = toMinutes(x.lateAfter);
    if (late === null || late <= open || late > close) throw new UserError(`${label}: the late cut-off must be after opening and no later than closing.`);
    out.lateAfter = x.lateAfter.trim();
  }
  return out;
}

const intIn = (v: unknown, lo: number, hi: number, label: string) => {
  if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw new UserError(`${label} must be a whole number from ${lo} to ${hi}.`);
  return v as number;
};

function validate(key: Key, value: unknown): unknown {
  switch (key) {
    case "work_hours": {
      const v = value as WorkHours;
      return { standard: hoursOk(v?.standard ?? null, "Ticket teams"), branding: hoursOk(v?.branding ?? null, "Branding") };
    }
    case "dsa_targets": {
      const v = value as DsaTargets;
      if (v.cutoff !== null && toMinutes(v.cutoff) === null) throw new UserError("The same-day cut-off must be a time (HH:MM).");
      const keys = new Set(categoriesFor("dsa", "crm").map((c) => c.key));
      const sameDay = (Array.isArray(v.sameDay) ? v.sameDay : []).filter((k) => keys.has(k));
      return { cutoff: v.cutoff?.trim() ?? null, sameDay, otherDays: intIn(v.otherDays, 1, 30, "Other DSA queries' working days") };
    }
    case "priority_targets": {
      const v = value as PriorityTargets;
      const t = (x: Target, label: string): Target => {
        if (x?.unit !== "hours" && x?.unit !== "days") throw new UserError(`${label}: choose working hours or working days.`);
        return { n: intIn(x.n, 1, x.unit === "hours" ? 72 : 60, label), unit: x.unit };
      };
      return Object.fromEntries(PRIORITY_KEYS.map((k) => [k, { ack: t(v?.[k]?.ack, `${k} acknowledge`), first: t(v?.[k]?.first, `${k} first action`) }]));
    }
    case "deadline_minimums": {
      const v = (value ?? {}) as Record<string, unknown>;
      const known = defaultMinimums();
      const out: Record<string, number> = {};
      for (const [k, d] of Object.entries(v)) {
        if (!(k in known)) throw new UserError(`Unknown query type: ${k}.`);
        out[k] = intIn(d, 0, 30, `Minimum for ${k}`);
      }
      return out;
    }
    case "holidays": {
      const v = (value ?? {}) as Record<string, Holiday[]>;
      const out: Record<string, Holiday[]> = {};
      for (const [year, list] of Object.entries(v)) {
        if (!/^20\d\d$/.test(year)) throw new UserError(`${year} isn't a year.`);
        out[year] = (Array.isArray(list) ? list : [])
          .map((h) => {
            const date = String(h?.date ?? "").trim();
            const name = String(h?.name ?? "").trim().slice(0, 80);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(year) || Number.isNaN(Date.parse(date))) throw new UserError(`${year}: "${date}" isn't a date in ${year}.`);
            if (!name) throw new UserError(`${year}: give the holiday on ${date} a name.`);
            const type = h?.type === "optional" ? "optional" : "holiday";
            return { date, name, type, ...(h?.placeholder ? { placeholder: true } : {}) } as Holiday;
          })
          .sort((a, b) => a.date.localeCompare(b.date));
      }
      return out;
    }
  }
}

// ---------- Audit log (administrative actions only) ----------

export type AuditEntry = {
  actor?: Person | null;
  /** A staff member's id when only the id and label are at hand. */
  actorId?: string | null;
  /** Who acted when it wasn't a signed-in staff member, e.g. "NB 360 (automatic)", "Suresh Yadav (DSA)". */
  actorLabel?: string;
  action: string;
  ticketId?: string | null;
  target: string;
  old?: unknown;
  new?: unknown;
  note?: string | null;
};
const show = (v: unknown) => (v === undefined || v === null || v === "" ? null : typeof v === "string" ? v : JSON.stringify(v));

export async function audit(env: Env, e: AuditEntry) {
  await run(
    env,
    "INSERT INTO audit_log (id, at, actor_id, actor_label, action, ticket_id, target, old_value, new_value, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    newId(),
    Date.now(),
    e.actor?.id ?? e.actorId ?? null,
    e.actor?.name ?? e.actorLabel ?? "NB 360",
    e.action,
    e.ticketId ?? null,
    e.target,
    show(e.old),
    show(e.new),
    e.note ?? null,
  );
}

export const AUDIT_ACTIONS: Record<string, string> = {
  "setting.change": "Changed a setting",
  "ticket.close": "Closed a ticket",
  "ticket.assign": "Assigned or reassigned",
  "ticket.reopen": "Reopened a ticket",
  "ticket.escalate": "Escalated a ticket",
  "ticket.priority": "Changed priority",
  "ticket.deadline": "Changed deadline",
  "invite.send": "Sent an invite",
  "routing.change": "Changed routing",
  "person.away": "Changed away status",
  "template.change": "Changed a saved reply",
  "ticket.delete": "Deleted a ticket",
  "catalog.download": "Downloaded a catalog PDF",
  "ticket.merge": "Merged a ticket",
  "view_as": "Viewed NB 360 as someone",
  "finance.send": "Sent a finance email",
  "finance.discard": "Discarded finance emails",
  "finance.restore": "Brought back finance emails",
  "branding.decide": "Decided on more Branding changes",
};

const SETTING_LABEL: Record<Key, string> = {
  work_hours: "Working hours",
  holidays: "Holiday calendar",
  dsa_targets: "DSA answer targets",
  priority_targets: "Priority targets",
  deadline_minimums: "Deadline minimums",
};

export const settingsHandlers = {
  /** Super admins: every setting, with the defaults filled in, and the query types for the minimums table. */
  "settings.get": async (ctx: Ctx, _a: Record<string, never>) => {
    await requireSuperAdmin(ctx);
    const s = await loadSettings(ctx.env);
    const r = await raw(ctx.env);
    const types = Object.entries(TEAM_CATEGORIES).flatMap(([team, cats]) => (cats ?? []).map((c) => ({ key: `${team}:${c.key}`, team, label: c.label })));
    return {
      ...s,
      saved: Object.fromEntries(KEYS.map((k) => [k, k in r])) as Record<Key, boolean>,
      dsaCategories: categoriesFor("dsa", "crm").map((c) => ({ key: c.key, label: c.label })),
      types,
    };
  },

  "settings.save": async (ctx: Ctx, a: { key: Key; value: unknown; reason?: string }) => {
    const me = await requireSuperAdmin(ctx);
    if (!KEYS.includes(a?.key)) throw new UserError("Unknown setting.");
    const value = validate(a.key, a.value);
    const before = await one<{ value: string }>(ctx.env, "SELECT value FROM settings WHERE key = ?", a.key);
    const next = JSON.stringify(value);
    if (before?.value === next) return { changed: false };
    await run(ctx.env, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", a.key, next);
    await audit(ctx.env, { actor: me, action: "setting.change", target: SETTING_LABEL[a.key], old: before?.value ?? null, new: next, note: a.reason?.trim() || null });
    return { changed: true };
  },

  "audit.list": async (ctx: Ctx, a: { page?: number; perPage?: number; action?: string; search?: string }) => {
    await requireAuditViewer(ctx);
    const per = Math.min(Math.max(Number(a?.perPage) || 25, 10), 100);
    const page = Math.max(Number(a?.page) || 1, 1);
    const where: string[] = [];
    const binds: unknown[] = [];
    if (a?.action && a.action in AUDIT_ACTIONS) (where.push("l.action = ?"), binds.push(a.action));
    if (a?.search?.trim()) {
      const q = `%${a.search.trim().toLowerCase()}%`;
      where.push("(LOWER(l.actor_label) LIKE ? OR LOWER(l.target) LIKE ? OR LOWER(COALESCE(l.note, '')) LIKE ?)");
      binds.push(q, q, q);
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (await one<{ n: number }>(ctx.env, `SELECT COUNT(*) AS n FROM audit_log l ${w}`, ...binds))?.n ?? 0;
    const rows = await all<{ id: string; at: number; actor_label: string; action: string; ticket_id: string | null; target: string; old_value: string | null; new_value: string | null; note: string | null }>(
      ctx.env,
      `SELECT l.* FROM audit_log l ${w} ORDER BY l.at DESC LIMIT ? OFFSET ?`,
      ...binds,
      per,
      (page - 1) * per,
    );
    return {
      total,
      page,
      perPage: per,
      actions: AUDIT_ACTIONS,
      rows: rows.map((r) => ({ _id: r.id, at: r.at, who: r.actor_label, action: r.action, actionLabel: AUDIT_ACTIONS[r.action] ?? r.action, ticketId: r.ticket_id, target: r.target, old: r.old_value, new: r.new_value, note: r.note })),
    };
  },
};
