/**
 * Reports: one week or month at a time. Raised and closed count within the period; open and overdue are as
 * of now. Deleted tickets and duplicates are left out, so each case counts once. Who sees what is set on the
 * server (everything, their verticals or teams, or City Ops' Location).
 */
import { useState } from "react";
import { api, useQuery, type ResultOf } from "./data";
import { Empty } from "../shared/ui";
import { ReportMaps } from "./ReportMaps";

type Report = ResultOf<"reports.get">;
type Row = Report["totals"];

const hours = (h: number | null) => (h === null ? "—" : h < 24 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1)} days`);
const score = (n: number | null) => (n === null ? "—" : `${n}/5`);

export function ReportsScreen() {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [start, setStart] = useState<number | undefined>(undefined);
  const [view, setView] = useState<"figures" | "maps">(location.hash === "#reports:maps" ? "maps" : "figures");
  const show = (v: "figures" | "maps") => (setView(v), history.replaceState(null, "", v === "maps" ? "#reports:maps" : "#reports"));
  const r = useQuery(api.reports.get, { period, start });

  return (
    <section className="stack">
      <div>
        <h1>Reports</h1>
        <p className="muted">
          {r ? `${r.scope}. ` : ""}Raised and closed count within the period; open and overdue are as of now. Deleted tickets and duplicates are left out, so each case
          counts once.
        </p>
      </div>
      <div className="bar">
        <div className="chips" role="tablist" aria-label="View">
          {(["figures", "maps"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chip on" : "chip"} onClick={() => show(v)}>
              {v === "figures" ? "Figures" : "Interaction maps"}
            </button>
          ))}
        </div>
        <div className="chips" role="tablist" aria-label="Period">
          {(["week", "month"] as const).map((p) => (
            <button key={p} role="tab" aria-selected={period === p} className={period === p ? "chip on" : "chip"} onClick={() => (setPeriod(p), setStart(undefined))}>
              {p === "week" ? "By week" : "By month"}
            </button>
          ))}
        </div>
        {r && (
          <select aria-label={period === "week" ? "Week" : "Month"} value={r.start} onChange={(e) => setStart(Number(e.target.value))}>
            {r.periods.map((p, i) => (
              <option key={p.start} value={p.start}>
                {p.label}
                {i === 0 ? (period === "week" ? " (this week)" : " (this month)") : ""}
              </option>
            ))}
          </select>
        )}
      </div>
      {r === undefined ? (
        <Empty>Loading…</Empty>
      ) : view === "maps" ? (
        <ReportMaps maps={r.maps} label={r.label} />
      ) : (
        <>
          <Tiles t={r.totals} />
          <Table title={`Trend: the ${period === "week" ? "eight weeks" : "eight months"} to ${r.label}`} rows={r.trend} first={period === "week" ? "Week" : "Month"} trend />
          <Table title="By answering team" rows={r.byTeam} first="Team" />
          <Table title="Who raises to whom" note="Each pair of teams that raised tickets to each other. Interaction maps draws this as a map." rows={r.between} first="From → to" />
          <Table title="By issue family" rows={r.byFamily} first="Family" />
          <Table title="By query type" rows={r.byQueryType} first="Query type" />
          <Table title="By VH" note="DSA queries and the tickets passed on from them." rows={r.byVh} first="VH" />
          <Table title="By bank" note="Tickets with a bank in their case details." rows={r.byBank} first="Bank" />
          {r.byLocation.length > 0 && <Table title="By location" note="The DSA's city, or the raiser's Location in the NB360 sheet." rows={r.byLocation} first="Location" />}
        </>
      )}
    </section>
  );
}

function Tiles({ t }: { t: Row }) {
  const tiles: [string, string, string?][] = [
    ["Raised", String(t.raised)],
    ["Closed", String(t.closed)],
    ["Open now", String(t.open)],
    ["Overdue now", String(t.overdue), t.overdue ? "late" : ""],
    ["Average time to close", hours(t.avgCloseHours)],
    ["Average TAT rating", score(t.avgTat)],
    ["Average quality rating", score(t.avgQuality)],
    ["Rated 2/5 or less", String(t.lowRatings), t.lowRatings ? "late" : ""],
  ];
  return (
    <div className="tiles">
      {tiles.map(([label, value, tone]) => (
        <div key={label} className="tile static">
          <div className="tile-label">{label}</div>
          <div className={`tile-value ${tone ?? ""}`}>{value}</div>
        </div>
      ))}
    </div>
  );
}

function Table({ title, note, rows, first, trend }: { title: string; note?: string; rows: Row[]; first: string; trend?: boolean }) {
  const shown = rows.filter((r) => trend || r.raised || r.closed || r.open);
  return (
    <div className="card stack-sm">
      <h3>{title}</h3>
      {note && <p className="muted small">{note}</p>}
      {shown.length === 0 ? (
        <Empty>Nothing in this period.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="tbl report-table">
            <thead>
              <tr>
                <th>{first}</th>
                <th className="num">Raised</th>
                <th className="num">Closed</th>
                {!trend && <th className="num">Open now</th>}
                {!trend && <th className="num">Overdue now</th>}
                <th className="num">Avg time to close</th>
                <th className="num">TAT</th>
                <th className="num">Quality</th>
                <th className="num">Rated ≤2</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="num">{r.raised}</td>
                  <td className="num">{r.closed}</td>
                  {!trend && <td className="num">{r.open}</td>}
                  {!trend && <td className={`num ${r.overdue ? "late" : ""}`}>{r.overdue}</td>}
                  <td className="num">{hours(r.avgCloseHours)}</td>
                  <td className="num">{score(r.avgTat)}</td>
                  <td className="num">{score(r.avgQuality)}</td>
                  <td className={`num ${r.lowRatings ? "late" : ""}`}>{r.lowRatings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
