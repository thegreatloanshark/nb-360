/**
 * Live interaction maps in Reports, drawn from NB 360's own tickets and incidents for the chosen week or month:
 * who raises to whom, where time is lost, what's oldest, which outages hurt most, and who needs help.
 * Each chart has its numbers beside it or a table under it, so nothing is read from colour alone.
 */
import type { ReactNode } from "react";
import { Empty } from "../shared/ui";
import type { ResultOf } from "./data";

type Maps = ResultOf<"reports.get">["maps"];

// One hue for magnitude; three fixed slots for the stages (validated categorical order: blue, orange, aqua).
const MAG = "#257de0";
const STAGE_COLOR: Record<string, string> = { toAck: "#257de0", withTeam: "#f47230", toClose: "#00b894" };

const hrs = (h: number | null) => (h === null ? "—" : h < 24 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1)} days`);
const when = (ms: number | null) =>
  ms === null ? "—" : new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function ReportMaps({ maps, label }: { maps: Maps; label: string }) {
  return (
    <>
      <Flow maps={maps} label={label} />
      <TimeLost maps={maps} />
      <Ageing maps={maps} />
      <Incidents maps={maps} />
      <Accountability maps={maps} />
    </>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="card stack-sm">
      <h3>{title}</h3>
      {note && <p className="muted small">{note}</p>}
      {children}
    </div>
  );
}

/** Raisers on the left, answering teams on the right; line width is the number of tickets. */
function Flow({ maps, label }: { maps: Maps; label: string }) {
  const { flow, nodes } = maps;
  if (!flow.length) return <Card title="Who raises to whom"><Empty>No tickets were raised in {label}.</Empty></Card>;
  const left = nodes.filter((n) => n.raised > 0);
  const right = nodes.filter((n) => n.received > 0);
  const rowH = 46, top = 28, w = 760, lx = 190, rx = w - 190;
  const h = top + Math.max(left.length, right.length) * rowH + 8;
  const yOf = (list: typeof nodes, team: string) => top + list.findIndex((n) => n.team === team) * rowH + rowH / 2;
  const max = Math.max(...flow.map((f) => f.count));
  const width = (c: number) => 2 + (c / max) * 14;
  return (
    <Card title="Who raises to whom" note={`Tickets raised in ${label}, from the team that raised them to the team that answers. Thicker lines carry more tickets; hover a line for its numbers.`}>
      <div className="map-scroll">
        <svg className="flow-map" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Who raised tickets to whom in ${label}`}>
          <text x={lx} y={14} className="map-head" textAnchor="end">Raised by</text>
          <text x={rx} y={14} className="map-head">Answered by</text>
          {flow.map((f) => {
            const y1 = yOf(left, f.from), y2 = yOf(right, f.to);
            const d = `M ${lx + 8} ${y1} C ${(lx + rx) / 2} ${y1}, ${(lx + rx) / 2} ${y2}, ${rx - 8} ${y2}`;
            const tip = `${labelOf(nodes, f.from)} → ${labelOf(nodes, f.to)}: ${f.count} ticket${f.count === 1 ? "" : "s"}${f.passOns ? `, ${f.passOns} passed on from another ticket` : ""}, ${f.open} still open`;
            return (
              <g key={`${f.from}>${f.to}`} className="flow-edge">
                <path d={d} fill="none" stroke={MAG} strokeOpacity={0.55} strokeWidth={width(f.count)} strokeLinecap="round" />
                <path d={d} fill="none" stroke="transparent" strokeWidth={Math.max(16, width(f.count) + 8)}>
                  <title>{tip}</title>
                </path>
              </g>
            );
          })}
          {left.map((n, i) => (
            <g key={`l${n.team}`}>
              <circle cx={lx} cy={top + i * rowH + rowH / 2} r={6} fill="#1f2329" />
              <text x={lx - 14} y={top + i * rowH + rowH / 2 + 4} textAnchor="end" className="map-label">
                {n.label} <tspan className="map-num">{n.raised}</tspan>
              </text>
            </g>
          ))}
          {right.map((n, i) => (
            <g key={`r${n.team}`}>
              <circle cx={rx} cy={top + i * rowH + rowH / 2} r={6} fill="#1f2329" />
              <text x={rx + 14} y={top + i * rowH + rowH / 2 + 4} className="map-label">
                <tspan className="map-num">{n.received}</tspan> {n.label}
              </text>
            </g>
          ))}
        </svg>
      </div>
      <details>
        <summary className="small">Show as a table</summary>
        <div className="table-wrap">
          <table className="tbl report-table">
            <thead>
              <tr><th>From → to</th><th className="num">Tickets</th><th className="num">Passed on</th><th className="num">Still open</th></tr>
            </thead>
            <tbody>
              {flow.map((f) => (
                <tr key={`${f.from}>${f.to}`}>
                  <td>{labelOf(nodes, f.from)} → {labelOf(nodes, f.to)}</td>
                  <td className="num">{f.count}</td>
                  <td className="num">{f.passOns}</td>
                  <td className="num">{f.open}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}
const labelOf = (nodes: Maps["nodes"], team: string) => nodes.find((n) => n.team === team)?.label ?? team;

/** Average time in each stage, stacked per answering team. L4 time overlaps "with the team", so it's a column. */
function TimeLost({ maps }: { maps: Maps }) {
  const { timeLost, stages } = maps;
  const stacked = stages.filter((s) => s.key !== "external");
  if (!timeLost.length) return <Card title="Where time is lost"><Empty>No tickets moved in this period.</Empty></Card>;
  const total = (r: Maps["timeLost"][number]) => stacked.reduce((n, s) => n + (r.hours[s.key] ?? 0), 0);
  const max = Math.max(1, ...timeLost.map(total));
  return (
    <Card title="Where time is lost" note="Average elapsed time in each stage, for each answering team's tickets that were open during the period. Hover a segment for its stage.">
      <div className="legend">
        {stacked.map((s) => (
          <span key={s.key}><i style={{ background: STAGE_COLOR[s.key] }} />{s.label}</span>
        ))}
      </div>
      <div className="stage-rows">
        {timeLost.map((r) => (
          <div key={r.team} className="stage-row">
            <div className="stage-name">{r.label}<span className="muted small"> · {r.tickets}</span></div>
            <div className="stage-bar" aria-hidden="true">
              {stacked.map((s) => {
                const v = r.hours[s.key];
                return v ? <span key={s.key} title={`${s.label}: ${hrs(v)}`} style={{ width: `${(v / max) * 100}%`, background: STAGE_COLOR[s.key] }} /> : null;
              })}
            </div>
            <div className="stage-total">{hrs(total(r))}</div>
          </div>
        ))}
      </div>
      <div className="table-wrap">
        <table className="tbl report-table">
          <thead>
            <tr>
              <th>Team</th>
              <th className="num">Tickets</th>
              {stages.map((s) => <th key={s.key} className="num" title={s.note}>{s.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {timeLost.map((r) => (
              <tr key={r.team}>
                <td>{r.label}</td>
                <td className="num">{r.tickets}</td>
                {stages.map((s) => <td key={s.key} className="num">{hrs(r.hours[s.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Open tickets now, by family and age: darker cells hold more tickets. */
function Ageing({ maps }: { maps: Maps }) {
  const { ageing, ages } = maps;
  if (!ageing.length) return <Card title="What's oldest"><Empty>Nothing is open.</Empty></Card>;
  const max = Math.max(1, ...ageing.flatMap((r) => r.counts));
  return (
    <Card title="What's oldest" note="Open tickets now, by issue family and how long ago they were raised. Case age counts from the case's own date (disbursement, upload or first pending), where the ticket has one.">
      <div className="table-wrap">
        <table className="tbl report-table heat">
          <thead>
            <tr>
              <th>Family</th>
              {ages.map((a) => <th key={a.key} className="num">{a.label}</th>)}
              <th className="num">Open</th>
              <th className="num">Oldest ticket</th>
              <th className="num">Average case age</th>
            </tr>
          </thead>
          <tbody>
            {ageing.map((r) => (
              <tr key={r.family}>
                <td>{r.label}</td>
                {r.counts.map((c, i) => (
                  <td key={ages[i].key} className="num cell" style={c ? { background: `rgba(37, 125, 224, ${0.12 + (c / max) * 0.6})`, color: c / max > 0.6 ? "#fff" : undefined } : undefined}>
                    {c || ""}
                  </td>
                ))}
                <td className="num">{r.total}</td>
                <td className={`num ${r.oldestDays > 14 ? "late" : ""}`}>{r.oldestDays} days</td>
                <td className="num">{r.avgCaseAgeDays === null ? "—" : `${Math.round(r.avgCaseAgeDays)} days`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Each outage active in the period, on one time axis: down until the workaround, then on the workaround until restored. */
function Incidents({ maps }: { maps: Maps }) {
  const { incidents } = maps;
  if (!incidents.length) return <Card title="Which outages hurt most"><Empty>No incidents were active in this period.</Empty></Card>;
  const now = Date.now();
  const start = Math.min(...incidents.map((i) => i.startedAt));
  const end = Math.max(now, ...incidents.map((i) => i.restoredAt ?? now));
  const pct = (ms: number) => ((ms - start) / Math.max(1, end - start)) * 100;
  return (
    <Card title="Which outages hurt most" note="Each incident active in the period, from its start to its restore (or now). The dark part is before any workaround; the light part, on a workaround.">
      <div className="legend">
        <span><i style={{ background: "#1f2329" }} />No workaround yet</span>
        <span><i style={{ background: "#9aa3ad" }} />Workaround in place</span>
      </div>
      <div className="inc-rows">
        {incidents.map((i) => {
          const wa = i.workaroundAt ?? i.restoredAt ?? now;
          const stop = i.restoredAt ?? now;
          return (
            <div key={i.id} className="inc-row">
              <div className="inc-name">
                <span className="mono small">{i.ref}</span> {i.affects}
                <div className="muted small">{i.owner} · {i.tickets} linked ticket{i.tickets === 1 ? "" : "s"}{i.ticketsOpen ? `, ${i.ticketsOpen} open` : ""}</div>
              </div>
              <div className="inc-track" title={`Started ${when(i.startedAt)} · workaround ${when(i.workaroundAt)} · restored ${when(i.restoredAt)}`}>
                <span className="inc-down" style={{ left: `${pct(i.startedAt)}%`, width: `${Math.max(0.6, pct(wa) - pct(i.startedAt))}%` }} />
                {wa < stop && <span className="inc-wa" style={{ left: `${pct(wa)}%`, width: `${pct(stop) - pct(wa)}%` }} />}
              </div>
              <div className="inc-total">{hrs((stop - i.startedAt) / 3_600_000)}{i.restoredAt ? "" : " so far"}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Per answering team: what it holds now, and its escalations, reopens and low ratings in the period. */
function Accountability({ maps }: { maps: Maps }) {
  const { accountability } = maps;
  if (!accountability.length) return null;
  const n = (v: number, warn = true) => <td className={`num ${warn && v ? "late" : ""}`}>{v}</td>;
  return (
    <Card title="Who needs help" note="Open, unassigned, overdue and waiting on a bank or vendor are as of now; the rest count within the period.">
      <div className="table-wrap">
        <table className="tbl report-table">
          <thead>
            <tr>
              <th>Team</th>
              <th className="num">Open</th>
              <th className="num">Unassigned</th>
              <th className="num">Overdue</th>
              <th className="num">On L4</th>
              <th className="num">Reached L2</th>
              <th className="num">Reached L3</th>
              <th className="num">Reopened</th>
              <th className="num">Rated ≤2</th>
              <th className="num">Closed</th>
            </tr>
          </thead>
          <tbody>
            {accountability.map((r) => (
              <tr key={r.team}>
                <td>{r.label}</td>
                {n(r.openNow, false)}
                {n(r.unassigned)}
                {n(r.overdue)}
                {n(r.l4Now, false)}
                {n(r.l2)}
                {n(r.l3)}
                {n(r.reopened)}
                {n(r.lowRatings)}
                {n(r.closed, false)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
