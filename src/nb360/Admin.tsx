/**
 * Super admins only: the Settings screen (working time, holiday calendar, answer targets, deadline minimums) and
 * the audit log of administrative actions. Settings is for every super admin; the audit log only for its one named
 * reader (people.audit_viewer), so other super admins don't see it.
 */
import { useState } from "react";
import { api, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, errText, fmtTime } from "../shared/ui";
import { TEAM_LABEL, type TicketTeam } from "./ticketRules";

type S = NonNullable<ResultOf<"settings.get">>;
type Hours = { days: number[]; open: string; close: string; lateAfter?: string };
type Holiday = { date: string; name: string; type: "holiday" | "optional"; placeholder?: boolean };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function SettingsScreen() {
  const s = useQuery(api.settings.get);
  if (s === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <div>
        <h1>Settings</h1>
        <p className="muted">
          For super admins. Every change is kept in the audit log with who made it, when, and the old and new values. Targets count only working time; holidays stop the clock for every team.
        </p>
      </div>
      <HoursCard s={s} />
      <HolidaysCard s={s} />
      <DsaCard s={s} />
      <PrioritiesCard s={s} />
      <MinimumsCard s={s} />
    </section>
  );
}

/** One card with a Save button and an optional reason, kept in the audit log. */
function SaveBar({ settingKey, value, check }: { settingKey: "work_hours" | "holidays" | "dsa_targets" | "priority_targets" | "deadline_minimums"; value: unknown; check?: () => string | null }) {
  const save = useMutation(api.settings.save);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack-sm">
      <div className="actions start">
        <input aria-label="Reason for the change" placeholder="Reason (optional, kept in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            const bad = check?.();
            if (bad) return setMsg({ ok: false, text: bad });
            setBusy(true);
            try {
              const r = await save({ key: settingKey, value, reason });
              setMsg({ ok: true, text: r.changed ? "Saved." : "No change to save." });
              setReason("");
            } catch (e) {
              setMsg({ ok: false, text: errText(e) });
            } finally {
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
      {msg && <div className={msg.ok ? "muted small" : "alert"}>{msg.text}</div>}
    </div>
  );
}

function HoursEditor({ label, value, onChange, late }: { label: string; value: Hours | null; onChange: (h: Hours | null) => void; late?: boolean }) {
  const h = value ?? { days: [], open: "", close: "" };
  const set = (patch: Partial<Hours>) => onChange({ ...h, ...patch });
  return (
    <div className="stack-sm">
      <h3>{label}</h3>
      {!value && <p className="muted small">Not set: every hour counts until this is saved.</p>}
      <div className="chips" role="group" aria-label={`${label}: working days`}>
        {DAYS.map((d, i) => (
          <button
            key={d}
            type="button"
            className={h.days.includes(i) ? "chip on" : "chip"}
            aria-pressed={h.days.includes(i)}
            onClick={() => set({ days: h.days.includes(i) ? h.days.filter((x) => x !== i) : [...h.days, i].sort() })}
          >
            {d}
          </button>
        ))}
      </div>
      <div className="grid2">
        <label>
          Opens
          <input type="time" value={h.open} onChange={(e) => set({ open: e.target.value })} />
        </label>
        <label>
          Closes
          <input type="time" value={h.close} onChange={(e) => set({ close: e.target.value })} />
        </label>
        {late && (
          <label>
            Raised after this counts from the next working day
            <input type="time" value={h.lateAfter ?? ""} onChange={(e) => set({ lateAfter: e.target.value || undefined })} />
          </label>
        )}
      </div>
    </div>
  );
}

function HoursCard({ s }: { s: S }) {
  const [v, setV] = useState({ standard: s.hours.standard as Hours | null, branding: s.hours.branding as Hours | null });
  return (
    <div className="card stack-sm">
      <h2>Working hours (India time)</h2>
      <p className="muted small">People can reply at any time; acknowledge, first-action, deadline and escalation targets count only these hours. Never shown to users.</p>
      <HoursEditor label="Ticket teams (CRM, Payouts, Banking Alliance, Collections, BFA, Program Management) and DSA queries" value={v.standard} onChange={(standard) => setV({ ...v, standard })} />
      <HoursEditor label="Branding" value={v.branding} onChange={(branding) => setV({ ...v, branding })} late />
      <SaveBar settingKey="work_hours" value={v} />
    </div>
  );
}

function HolidaysCard({ s }: { s: S }) {
  const [v, setV] = useState<Record<string, Holiday[]>>(() => {
    const { legacy: _old, ...years } = s.holidays as Record<string, Holiday[]>;
    return years;
  });
  const years = Object.keys(v).sort();
  const thisYear = String(new Date().getFullYear());
  const [year, setYear] = useState(years.includes(thisYear) ? thisYear : (years.at(-1) ?? thisYear));
  const list = v[year] ?? [];
  const setList = (l: Holiday[]) => setV({ ...v, [year]: l });
  const [newYear, setNewYear] = useState("");
  return (
    <div className="card stack-sm">
      <h2>Holiday calendar</h2>
      <p className="muted small">Fixed and optional holidays both stop the clock for every team, Branding included. The site stays open; new work counts from the next working day.</p>
      <div className="actions start">
        <div className="chips">
          {years.map((y) => (
            <button key={y} className={y === year ? "chip on" : "chip"} onClick={() => setYear(y)}>
              {y}
              {v[y]?.some((h) => h.placeholder) ? " (placeholder)" : ""}
            </button>
          ))}
        </div>
        <input aria-label="Add a year" placeholder="Add year, e.g. 2028" value={newYear} onChange={(e) => setNewYear(e.target.value)} style={{ width: 150 }} />
        <button
          className="btn"
          disabled={!/^20\d\d$/.test(newYear) || newYear in v}
          onClick={() => {
            // A new year starts as a copy of the latest year's dates, marked as a placeholder.
            const last = v[years.at(-1) ?? ""] ?? [];
            setV({ ...v, [newYear]: last.map((h) => ({ ...h, date: newYear + h.date.slice(4), placeholder: true })) });
            setYear(newYear);
            setNewYear("");
          }}
        >
          Add year
        </button>
      </div>
      {list.some((h) => h.placeholder) && (
        <p className="muted small">{year} uses the previous year's dates as a placeholder. Correct them when Darwinbox publishes {year}'s list, then untick "Placeholder".</p>
      )}
      <table className="tbl">
        <thead>
          <tr>
            <th>Date</th>
            <th>Occasion</th>
            <th>Type</th>
            <th>Placeholder</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((h, i) => (
            <tr key={i}>
              <td>
                <input type="date" aria-label="Date" value={h.date} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} />
              </td>
              <td>
                <input aria-label="Occasion" value={h.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              </td>
              <td>
                <select aria-label="Type" value={h.type} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, type: e.target.value as Holiday["type"] } : x)))}>
                  <option value="holiday">Holiday</option>
                  <option value="optional">Optional Holiday</option>
                </select>
              </td>
              <td>
                <input type="checkbox" aria-label="Placeholder" checked={!!h.placeholder} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, placeholder: e.target.checked || undefined } : x)))} />
              </td>
              <td>
                <button className="btn ghost" aria-label="Remove" onClick={() => setList(list.filter((_, j) => j !== i))}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <button className="btn" onClick={() => setList([...list, { date: `${year}-01-01`, name: "", type: "holiday" }])}>
          + Add a holiday to {year}
        </button>
      </div>
      <SaveBar settingKey="holidays" value={v} />
    </div>
  );
}

function DsaCard({ s }: { s: S }) {
  const [v, setV] = useState(s.dsa);
  return (
    <div className="card stack-sm">
      <h2>DSA answer targets</h2>
      <p className="muted small">DSAs and VHs see only the resulting date. Same-day query types are due at closing that working day if raised before the cut-off, otherwise at closing the next working day.</p>
      <h3>Same-day query types</h3>
      <div className="chips">
        {s.dsaCategories.map((c) => (
          <button
            key={c.key}
            className={v.sameDay.includes(c.key) ? "chip on" : "chip"}
            aria-pressed={v.sameDay.includes(c.key)}
            onClick={() => setV({ ...v, sameDay: v.sameDay.includes(c.key) ? v.sameDay.filter((k) => k !== c.key) : [...v.sameDay, c.key] })}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="grid2">
        <label>
          Same-day cut-off
          <input type="time" value={v.cutoff ?? ""} onChange={(e) => setV({ ...v, cutoff: e.target.value || null })} />
        </label>
        <label>
          Other query types: working days
          <input type="number" min={1} max={30} value={v.otherDays} onChange={(e) => setV({ ...v, otherDays: Number(e.target.value) })} />
        </label>
      </div>
      <SaveBar settingKey="dsa_targets" value={v} />
    </div>
  );
}

function PrioritiesCard({ s }: { s: S }) {
  const [v, setV] = useState(s.priorities);
  const keys = Object.keys(v) as (keyof typeof v)[];
  type T = { n: number; unit: "hours" | "days" };
  const cell = (k: keyof typeof v, which: "ack" | "first") => {
    const t = v[k][which] as T;
    const set = (patch: Partial<T>) => setV({ ...v, [k]: { ...v[k], [which]: { ...t, ...patch } } });
    return (
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="number" min={1} aria-label={`${k} ${which} amount`} value={t.n} onChange={(e) => set({ n: Number(e.target.value) })} style={{ width: 72 }} />
        <select aria-label={`${k} ${which} unit`} value={t.unit} onChange={(e) => set({ unit: e.target.value as T["unit"] })} style={{ width: "auto" }}>
          <option value="hours">working hours</option>
          <option value="days">working days</option>
        </select>
      </div>
    );
  };
  return (
    <div className="card stack-sm">
      <h2>Priority targets</h2>
      <p className="muted small">Counted from when a ticket is raised. Screens show only the resulting dates.</p>
      <table className="tbl">
        <thead>
          <tr>
            <th>Priority</th>
            <th>Acknowledge within</th>
            <th>First action within</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{cell(k, "ack")}</td>
              <td>{cell(k, "first")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <SaveBar settingKey="priority_targets" value={v} />
    </div>
  );
}

function MinimumsCard({ s }: { s: S }) {
  const [v, setV] = useState<Record<string, number>>(s.minimums);
  const teams = [...new Set(s.types.map((t) => t.team))];
  return (
    <div className="card stack-sm">
      <h2>Deadline minimums</h2>
      <p className="muted small">The earliest deadline a raiser may set, in working days (0: no minimum). Raisers see only the earliest date.</p>
      <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
        {teams.map((team) => (
          <div key={team} className="stack-sm">
            <h3>{TEAM_LABEL[team as TicketTeam] ?? team}</h3>
            {s.types
              .filter((t) => t.team === team)
              .map((t) => (
                <label key={t.key} style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: "normal" }}>
                  <input type="number" min={0} max={30} value={v[t.key] ?? 0} onChange={(e) => setV({ ...v, [t.key]: Number(e.target.value) })} style={{ width: 64 }} />
                  {t.label}
                </label>
              ))}
          </div>
        ))}
      </div>
      <SaveBar settingKey="deadline_minimums" value={v} />
    </div>
  );
}

// ---------- Audit log ----------

export function AuditLog() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [search, setSearch] = useState("");
  const data = useQuery(api.audit.list, { page, perPage: 25, action: action || undefined, search: search || undefined });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1;
  return (
    <section className="stack">
      <div>
        <h1>Audit log</h1>
        <p className="muted">
          Administrative actions only: settings changes, closing, assigning, reopening and escalating tickets, priority and deadline changes, and invites. Who did it, when, and the old and new value. Only you can read this log.
        </p>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input aria-label="Search" style={{ flex: "1 1 280px" }} placeholder="Search person, ticket or setting…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} />
        <select aria-label="Action" style={{ flex: "0 1 260px" }} value={action} onChange={(e) => (setAction(e.target.value), setPage(1))}>
          <option value="">Every action</option>
          {Object.entries(data?.actions ?? {}).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {data === undefined ? (
        <p className="muted">Loading…</p>
      ) : !data.rows.length ? (
        <Empty>Nothing recorded yet.</Empty>
      ) : (
        <>
          <table className="tbl card">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>On</th>
                <th>Change</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r._id}>
                  <td className="small">{fmtTime(r.at)}</td>
                  <td className="small">{r.who}</td>
                  <td className="small">{r.actionLabel}</td>
                  <td className="small">{r.ticketId ? <a href={`#tickets:${r.ticketId}`}>{r.target}</a> : r.target}</td>
                  <td className="small">
                    <Change old={r.old} next={r.new} />
                  </td>
                  <td className="small muted">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span className="muted small">{data.total} recorded</span>
            <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
              ‹
            </button>
            <span className="small">
              Page {page} of {pages}
            </span>
            <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
              ›
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const pretty = (v: string | null) => {
  if (v === null) return "(none)";
  try {
    return JSON.stringify(JSON.parse(v), null, 2);
  } catch {
    return v;
  }
};
function Change({ old, next }: { old: string | null; next: string | null }) {
  if (old === null && next === null) return <span className="muted">—</span>;
  const long = (old?.length ?? 0) + (next?.length ?? 0) > 60 || old?.startsWith("{") || next?.startsWith("{");
  if (!long) return <span>{old ?? "(none)"} → {next ?? "(none)"}</span>;
  return (
    <details>
      <summary>Show old and new values</summary>
      <div className="grid2">
        <pre className="small">{pretty(old)}</pre>
        <pre className="small">{pretty(next)}</pre>
      </div>
    </details>
  );
}
