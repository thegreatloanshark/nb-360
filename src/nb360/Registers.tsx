/**
 * Incidents (shared outages, with the tickets they affect) and the Hold and Missing-MIS registers, plus the
 * panel on each ticket that links it to an incident and shows the register entries for its LAN.
 * Who can change what is decided on the server; these screens only hide what a person can't do.
 */
import { useEffect, useState } from "react";
import { api, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, Pill, errText, fmtDeadline, fmtTime } from "../shared/ui";
import { TEAM_LABEL, type TicketTeam } from "./ticketRules";

type Options = ResultOf<"registers.options">;
type Incident = NonNullable<ResultOf<"incidents.get">>["incident"];
type Hold = ResultOf<"holds.list">["rows"][number];
type Mis = ResultOf<"mis.list">["rows"][number];
type LogRow = NonNullable<ResultOf<"holds.get">>["log"][number];
type TicketLink = NonNullable<ResultOf<"holds.get">>["tickets"][number];

const rs = (n: number | null | undefined) => (n == null ? "—" : `₹${n.toLocaleString("en-IN")}`);
/** A YYYY-MM-DD date as "3 Dec 2026". */
const day = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "—";
const ago = (days: number) => (days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`);
const hoursText = (h: number) => (h < 24 ? `${Math.round(h)} h` : `${(h / 24).toFixed(1)} days`);

/** The part of the hash after "#page:", e.g. "hold:abc" for "#registers:hold:abc". */
function useHashPart(page: string) {
  const read = () => (location.hash.startsWith(`#${page}:`) ? location.hash.slice(page.length + 2) : "");
  const [part, setPart] = useState(read);
  useEffect(() => {
    const on = () => setPart(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  });
  return part;
}
const go = (hash: string) => {
  location.hash = hash;
};

const INCIDENT_STATUS: Record<Incident["status"], [string, "bad" | "wait" | "ok" | "plain"]> = {
  open: ["Open", "bad"],
  workaround: ["Workaround in place", "wait"],
  restored: ["Restored", "ok"],
  verified: ["Verified, closed", "plain"],
};

function History({ log }: { log: LogRow[] }) {
  if (!log.length) return null;
  return (
    <div className="card stack-sm">
      <h3>History</h3>
      <ul className="recent">
        {log.map((l) => (
          <li key={l.id} className="small">
            <strong>{l.action[0].toUpperCase() + l.action.slice(1)}</strong>
            {l.body && <>: {l.body}</>}
            <span className="muted">
              {" "}
              · {l.by}, {fmtTime(l.at)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tickets({ rows, hidden = 0, title = "Tickets" }: { rows: TicketLink[]; hidden?: number; title?: string }) {
  return (
    <div className="card stack-sm">
      <h3>{title}</h3>
      {rows.length === 0 && !hidden && <p className="muted small">None.</p>}
      {rows.map((t) => (
        <button key={t._id} className="row" onClick={() => go(`#tickets:${t._id}`)}>
          <span>
            <span className="mono small">{t.no}</span> {t.subject}
          </span>
          <span className="pills">
            <Pill tone={t.status === "closed" ? "plain" : t.status === "resolved" ? "ok" : "wait"}>
              {t.status === "closed" ? "Closed" : t.status === "resolved" ? "Resolved" : "Open"}
            </Pill>
            <span className="muted small">
              {TEAM_LABEL[t.fromTeam as TicketTeam]} → {TEAM_LABEL[t.toTeam as TicketTeam]}
            </span>
          </span>
        </button>
      ))}
      {hidden > 0 && <p className="muted small">And {hidden} more between other teams.</p>}
    </div>
  );
}

/** A small form with one text box (and optional extra fields) that sends an update. */
function ActionForm({
  title,
  hint,
  label,
  optional,
  extra,
  submit,
  onSubmit,
  onDone,
}: {
  title: string;
  hint?: string;
  label: string;
  optional?: boolean;
  extra?: React.ReactNode;
  submit: string;
  onSubmit: (body: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const [body, setBody] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="card stack-sm rate">
      <h3>{title}</h3>
      {hint && <p className="muted small">{hint}</p>}
      {extra}
      <label>
        {label}
        {optional && <span className="muted"> (optional)</span>}
        <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={busy || (!optional && !body.trim())}
          onClick={async () => {
            setErr("");
            setBusy(true);
            try {
              await onSubmit(body);
              onDone();
            } catch (e) {
              setErr(errText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {submit}
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------- Incidents ----------

export function IncidentsScreen() {
  const id = useHashPart("incidents");
  return id ? <IncidentDetail id={id} /> : <IncidentList />;
}

function IncidentList() {
  const [view, setView] = useState<"live" | "closed" | "all">("live");
  const [opening, setOpening] = useState(false);
  const rows = useQuery(api.incidents.list, { view });
  const opts = useQuery(api.registers.options);
  return (
    <section className="stack">
      <div>
        <h1>Incidents</h1>
        <p className="muted">
          One record for a shared outage, such as a bank portal or PAN verification being down. Tickets it affects are linked to it, and when it's restored their
          open tickets are marked resolved together. VHs see open incidents as a notice in VH360.
        </p>
      </div>
      <div className="bar">
        <div className="chips" role="tablist" aria-label="Which incidents">
          {(
            [
              ["live", "Open"],
              ["closed", "Restored"],
              ["all", "All"],
            ] as const
          ).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chip on" : "chip"} onClick={() => setView(v)}>
              {l}
            </button>
          ))}
        </div>
        {opts?.canManageIncidents && !opening && (
          <button className="btn primary" onClick={() => setOpening(true)}>
            Open an incident
          </button>
        )}
      </div>
      {opening && opts && <IncidentForm opts={opts} onDone={(newId) => (setOpening(false), newId && go(`#incidents:${newId}`))} />}
      {rows === undefined ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>{view === "live" ? "No open incidents." : "None yet."}</Empty>
      ) : (
        <div className="tbl-wrap card">
          <table className="tbl clickable">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Affects</th>
                <th>Status</th>
                <th>Since</th>
                <th>Down for</th>
                <th>Tickets</th>
                <th>Worked by</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i._id} onClick={() => go(`#incidents:${i._id}`)}>
                  <td>
                    <span className="mono small">{i.no}</span>
                    <br />
                    {i.title}
                  </td>
                  <td>{i.affects}</td>
                  <td>
                    <Pill tone={INCIDENT_STATUS[i.status][1]}>{INCIDENT_STATUS[i.status][0]}</Pill>
                  </td>
                  <td className="small">{fmtTime(i.startedAt)}</td>
                  <td className="small">{hoursText(i.hoursDown)}</td>
                  <td className="small">
                    {i.openTickets} open · {i.tickets} in all
                  </td>
                  <td className="small">{TEAM_LABEL[i.ownerTeam]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function IncidentForm({ opts, ticketId, onDone }: { opts: Options; ticketId?: string; onDone: (id?: string) => void }) {
  const create = useMutation(api.incidents.create);
  const nowLocal = () => {
    const d = new Date(Date.now() + 5.5 * 3_600_000);
    return d.toISOString().slice(0, 16);
  };
  const [f, setF] = useState({ title: "", affects: "", kind: "bank", ownerTeam: "banking_alliance", startedAt: nowLocal(), description: "", workaround: "", showVh: true });
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="card stack-sm rate form-narrow">
      <h3>Open an incident</h3>
      <p className="muted small">For an outage that affects many cases or DSAs. Every team's admins are told.{ticketId ? " This ticket is linked to it." : ""}</p>
      <label>
        What's wrong
        <input value={f.title} placeholder="Login failing for all DSAs" onChange={set("title")} />
      </label>
      <label>
        Bank portal or system affected
        <input value={f.affects} placeholder="BOM portal" onChange={set("affects")} />
      </label>
      <div className="detail-row">
        <label>
          Kind
          <select value={f.kind} onChange={set("kind")}>
            {opts.incidentKinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Worked by
          <select value={f.ownerTeam} onChange={set("ownerTeam")}>
            {opts.teams.map((t) => (
              <option key={t.team} value={t.team}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Started (India time; it can be before anyone reported it)
        <input type="datetime-local" value={f.startedAt} onChange={set("startedAt")} />
      </label>
      <label>
        Details <span className="muted">(optional)</span>
        <textarea rows={3} value={f.description} onChange={set("description")} />
      </label>
      <label>
        Workaround, if there is one <span className="muted">(optional)</span>
        <textarea rows={2} value={f.workaround} onChange={set("workaround")} />
      </label>
      <label className="check">
        <input type="checkbox" checked={f.showVh} onChange={(e) => setF({ ...f, showVh: e.target.checked })} />
        Show VHs a notice in VH360 while it's open
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!f.title.trim() || !f.affects.trim()}
          onClick={async () => {
            setErr("");
            try {
              const started = f.startedAt ? Date.parse(`${f.startedAt}:00+05:30`) : undefined;
              const r = await create({ ...f, startedAt: started, ticketId });
              onDone(r.id);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Open the incident
        </button>
        <button className="btn ghost" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function IncidentDetail({ id }: { id: string }) {
  const r = useQuery(api.incidents.get, { id });
  const update = useMutation(api.incidents.update);
  const [form, setForm] = useState<"" | "note" | "workaround" | "restored" | "verified" | "reopen">("");
  const [err, setErr] = useState("");
  if (r === undefined) return <Empty>Loading…</Empty>;
  if (r === null) return <Empty>Incident not found.</Empty>;
  const i = r.incident;
  const live = i.status === "open" || i.status === "workaround";
  const send = (action: typeof form) => (body: string) => update({ id, action: action as "note", body });
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#incidents")}>
        ← All incidents
      </button>
      <div className="bar">
        <div>
          <div className="mono small muted">{i.no}</div>
          <h1>
            {i.affects}: {i.title}
          </h1>
          <p className="muted">
            Opened by {i.openedBy ?? "?"} · worked by {TEAM_LABEL[i.ownerTeam]} · {i.showVh ? "VHs see a notice while it's open" : "not shown to VHs"}
          </p>
        </div>
        <Pill tone={INCIDENT_STATUS[i.status][1]}>{INCIDENT_STATUS[i.status][0]}</Pill>
      </div>
      <div className="split ticket-split">
        <div className="stack">
          <div className="card stack-sm">
            <dl className="details">
              <div>
                <dt>Started</dt>
                <dd>{fmtDeadline(i.startedAt)}</dd>
              </div>
              {i.workaroundAt && (
                <div>
                  <dt>Workaround from</dt>
                  <dd>{fmtDeadline(i.workaroundAt)}</dd>
                </div>
              )}
              {i.restoredAt && (
                <div>
                  <dt>Restored</dt>
                  <dd>{fmtDeadline(i.restoredAt)}</dd>
                </div>
              )}
              {i.verifiedAt && (
                <div>
                  <dt>Verified</dt>
                  <dd>{fmtDeadline(i.verifiedAt)}</dd>
                </div>
              )}
              <div>
                <dt>{live ? "Down for" : "Was down for"}</dt>
                <dd className={live ? "late" : ""}>{hoursText(i.hoursDown)}</dd>
              </div>
              <div>
                <dt>Tickets</dt>
                <dd>
                  {i.openTickets} open · {i.tickets} in all
                </dd>
              </div>
            </dl>
            {i.description && <p className="msg-body">{i.description}</p>}
            {i.workaround && (
              <div className="note">
                <strong>Workaround:</strong> {i.workaround}
              </div>
            )}
          </div>
          <Tickets rows={r.tickets} hidden={r.hiddenTickets} title="Linked tickets" />
        </div>
        <div className="stack">
          {r.can.update && !form && (
            <div className="actions start">
              <button className="btn" onClick={() => setForm("note")}>
                Add an update
              </button>
              {live && (
                <button className="btn" onClick={() => setForm("workaround")}>
                  {i.workaround ? "Change the workaround" : "Add a workaround"}
                </button>
              )}
              {live && (
                <button className="btn primary" onClick={() => setForm("restored")}>
                  Mark restored
                </button>
              )}
              {i.status === "restored" && (
                <button className="btn primary" onClick={() => setForm("verified")}>
                  Verify and close
                </button>
              )}
              {!live && (
                <button className="btn ghost" onClick={() => setForm("reopen")}>
                  It's down again
                </button>
              )}
              <button className="btn ghost" onClick={() => void update({ id, action: "edit", showVh: !i.showVh }).catch((e) => setErr(errText(e)))}>
                {i.showVh ? "Hide from VHs" : "Show to VHs"}
              </button>
            </div>
          )}
          {err && <div className="alert">{err}</div>}
          {form === "note" && <ActionForm title="Add an update" label="Update" submit="Add" onSubmit={send("note")} onDone={() => setForm("")} />}
          {form === "workaround" && (
            <ActionForm
              title="Workaround"
              hint="Every open ticket linked to it gets a staff note, and VHs see it in their notice."
              label="What to do meanwhile"
              submit="Save the workaround"
              onSubmit={send("workaround")}
              onDone={() => setForm("")}
            />
          )}
          {form === "restored" && (
            <ActionForm
              title="Mark restored"
              hint={`Its ${i.openTickets} open linked ticket${i.openTickets === 1 ? "" : "s"} are marked resolved, and each raiser confirms and closes, or says it isn't fixed.`}
              label="What was fixed, and the evidence (bank's confirmation, a test login)"
              submit="Mark restored"
              onSubmit={send("restored")}
              onDone={() => setForm("")}
            />
          )}
          {form === "verified" && (
            <ActionForm title="Verify and close" label="How it was checked" optional submit="Close the incident" onSubmit={send("verified")} onDone={() => setForm("")} />
          )}
          {form === "reopen" && <ActionForm title="It's down again" label="What's failing" submit="Reopen" onSubmit={send("reopen")} onDone={() => setForm("")} />}
          <History log={r.log} />
        </div>
      </div>
    </section>
  );
}

// ---------- Registers ----------

export function RegistersScreen() {
  const part = useHashPart("registers");
  const [kind, id] = part.split(":");
  const which: "hold" | "mis" = kind === "mis" ? "mis" : "hold";
  const opts = useQuery(api.registers.options);
  if (id) return which === "hold" ? <HoldDetail id={id} opts={opts} /> : <MisDetail id={id} opts={opts} />;
  return (
    <section className="stack">
      <div>
        <h1>Registers</h1>
        <p className="muted">
          Kept by Payouts, Banking Alliance and BFA; everyone else reads them. Both copy to the NB360 sheet. A ticket with the same LAN shows its entries.
        </p>
      </div>
      <div className="chips" role="tablist" aria-label="Register">
        <button role="tab" aria-selected={which === "hold"} className={which === "hold" ? "chip on" : "chip"} onClick={() => go("#registers:hold")}>
          Hold register
        </button>
        <button role="tab" aria-selected={which === "mis"} className={which === "mis" ? "chip on" : "chip"} onClick={() => go("#registers:mis")}>
          Missing MIS
        </button>
      </div>
      {which === "hold" ? <HoldList opts={opts} /> : <MisList opts={opts} />}
    </section>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "bad" | "wait" | "" }) {
  return (
    <div className={`tile static ${tone ?? ""}`}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
    </div>
  );
}

function ListBar<V extends string>({
  views,
  view,
  setView,
  search,
  setSearch,
  placeholder,
  add,
}: {
  views: [V, string][];
  view: V;
  setView: (v: V) => void;
  search: string;
  setSearch: (s: string) => void;
  placeholder: string;
  add?: React.ReactNode;
}) {
  return (
    <div className="bar">
      <div className="chips" role="tablist">
        {views.map(([v, l]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chip on" : "chip"} onClick={() => setView(v)}>
            {l}
          </button>
        ))}
      </div>
      <div className="actions">
        <input className="search" value={search} placeholder={placeholder} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
        {add}
      </div>
    </div>
  );
}

function HoldList({ opts }: { opts?: Options }) {
  const [view, setView] = useState<"open" | "closed" | "all">("open");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const r = useQuery(api.holds.list, { view, search });
  return (
    <>
      {r && (
        <div className="tiles">
          <Tile label="On hold now" value={String(r.summary.open)} />
          <Tile label="Payout held" value={rs(r.summary.amount)} />
          <Tile label="On hold over 30 days" value={String(r.summary.over30)} tone={r.summary.over30 ? "bad" : ""} />
        </div>
      )}
      <ListBar
        views={[
          ["open", "On hold"],
          ["closed", "Cleared"],
          ["all", "All"],
        ]}
        view={view}
        setView={setView}
        search={search}
        setSearch={setSearch}
        placeholder="LAN, DSA code, bank or HOLD000012"
        add={
          opts?.canEditRegisters &&
          !adding && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              Add a hold
            </button>
          )
        }
      />
      {adding && opts && <HoldForm opts={opts} onDone={(id) => (setAdding(false), id && go(`#registers:hold:${id}`))} />}
      {r === undefined ? (
        <Empty>Loading…</Empty>
      ) : r.rows.length === 0 ? (
        <Empty>{search ? "Nothing matches." : view === "open" ? "Nothing on hold." : "None yet."}</Empty>
      ) : (
        <div className="tbl-wrap card">
          <table className="tbl clickable">
            <thead>
              <tr>
                <th>Hold</th>
                <th>Case</th>
                <th>DSA</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>{view === "open" ? "On hold for" : "Was on hold"}</th>
                <th>Owner</th>
                <th>Next action</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((h) => (
                <tr key={h._id} onClick={() => go(`#registers:hold:${h._id}`)}>
                  <td className="mono small">{h.no}</td>
                  <td className="small">
                    <span className="mono">{h.lan}</span>
                    <br />
                    {h.bank}
                  </td>
                  <td className="small">
                    {h.dsaName ?? "—"}
                    {h.dsaCode && <span className="tag">{h.dsaCode}</span>}
                  </td>
                  <td>{rs(h.amount)}</td>
                  <td className="small">
                    {h.reasonLabel}
                    {h.reasonNote && <span className="muted">: {h.reasonNote}</span>}
                  </td>
                  <td className={h.open && h.ageDays > 30 ? "late" : ""}>{ago(h.ageDays)}</td>
                  <td className="small">{h.owner ?? <span className="late">No owner</span>}</td>
                  <td className="small">
                    {h.nextAction || <span className="muted">—</span>}
                    {h.nextActionDue && <div className={h.nextActionLate ? "late" : "muted"}>by {day(h.nextActionDue)}</div>}
                  </td>
                  <td>
                    <Pill tone={h.open ? (h.status === "release_requested" ? "ok" : "wait") : "plain"}>{h.statusLabel}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

type HoldFields = {
  lan: string; bank: string; dsaCode: string; dsaName: string; amount: string; reason: string; reasonNote: string; evidence: string; heldSince: string;
  ownerId: string; nextAction: string; nextActionDue: string;
};

function HoldForm({ opts, hold, prefill, ticketId, onDone }: { opts: Options; hold?: Hold; prefill?: Partial<HoldFields>; ticketId?: string; onDone: (id?: string) => void }) {
  const save = useMutation(api.holds.save);
  const [f, setF] = useState<HoldFields>({
    lan: hold?.lan ?? prefill?.lan ?? "",
    bank: hold?.bank ?? prefill?.bank ?? "",
    dsaCode: hold?.dsaCode ?? prefill?.dsaCode ?? "",
    dsaName: hold?.dsaName ?? prefill?.dsaName ?? "",
    amount: hold?.amount != null ? String(hold.amount) : (prefill?.amount ?? ""),
    reason: hold?.reason ?? "",
    reasonNote: hold?.reasonNote ?? "",
    evidence: hold?.evidence ?? "",
    heldSince: hold?.heldSince ?? prefill?.heldSince ?? opts.today,
    ownerId: hold?.ownerId ?? "",
    nextAction: hold?.nextAction ?? "",
    nextActionDue: hold?.nextActionDue ?? "",
  });
  const [err, setErr] = useState("");
  const set = (k: keyof HoldFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="card stack-sm rate form-narrow">
      <h3>{hold ? `Edit ${hold.no}` : "Add a hold"}</h3>
      <div className="detail-row">
        <label>
          LAN
          <input value={f.lan} onChange={set("lan")} />
        </label>
        <label>
          Bank
          <input value={f.bank} onChange={set("bank")} />
        </label>
      </div>
      <div className="detail-row">
        <label>
          DSA code <span className="muted">(optional)</span>
          <input value={f.dsaCode} placeholder="NBST400205" onChange={set("dsaCode")} />
        </label>
        <label>
          DSA name <span className="muted">(optional)</span>
          <input value={f.dsaName} onChange={set("dsaName")} />
        </label>
      </div>
      <div className="detail-row">
        <label>
          Payout held (₹)
          <input inputMode="decimal" value={f.amount} onChange={set("amount")} />
        </label>
        <label>
          On hold since
          <input type="date" max={opts.today} value={f.heldSince} onChange={set("heldSince")} />
        </label>
      </div>
      <label>
        Why it's on hold
        <select value={f.reason} onChange={set("reason")}>
          <option value="">Pick a reason</option>
          {opts.holdReasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Reason in a line {f.reason !== "other" && <span className="muted">(optional)</span>}
        <input value={f.reasonNote} onChange={set("reasonNote")} />
      </label>
      <label>
        Evidence <span className="muted">(what shows it: the bank's mail, the missing document, the recovery working)</span>
        <textarea rows={2} value={f.evidence} onChange={set("evidence")} />
      </label>
      <label>
        Owner
        <select value={f.ownerId} onChange={set("ownerId")}>
          <option value="">Not yet</option>
          {opts.owners.map((o) => (
            <option key={o._id} value={o._id}>
              {o.name} ({TEAM_LABEL[o.team as TicketTeam] ?? o.team})
            </option>
          ))}
        </select>
      </label>
      <div className="detail-row">
        <label>
          Next action
          <input value={f.nextAction} onChange={set("nextAction")} />
        </label>
        <label>
          By
          <input type="date" value={f.nextActionDue} onChange={set("nextActionDue")} />
        </label>
      </div>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!f.lan.trim() || !f.bank.trim() || !f.reason}
          onClick={async () => {
            setErr("");
            try {
              const r = await save({ ...f, id: hold?._id, amount: f.amount.trim() || null, ticketId });
              onDone(r.id);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {hold ? "Save" : "Add to the register"}
        </button>
        <button className="btn ghost" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function HoldDetail({ id, opts }: { id: string; opts?: Options }) {
  const r = useQuery(api.holds.get, { id });
  const act = useMutation(api.holds.action);
  const [form, setForm] = useState<"" | "edit" | "note" | "release_requested" | "released" | "recovered" | "cancelled" | "reopen">("");
  const [ref, setRef] = useState("");
  const [amount, setAmount] = useState("");
  if (r === undefined) return <Empty>Loading…</Empty>;
  if (r === null) return <Empty>Hold not found.</Empty>;
  const h = r.hold;
  const done = () => (setForm(""), setRef(""), setAmount(""));
  const send = (action: Exclude<typeof form, "" | "edit">) => (body: string) => act({ id, action, body, ref, amount });
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#registers:hold")}>
        ← Hold register
      </button>
      <div className="bar">
        <div>
          <div className="mono small muted">{h.no}</div>
          <h1>
            LAN {h.lan}, {h.bank}
          </h1>
          <p className="muted">
            {h.reasonLabel}
            {h.reasonNote && `: ${h.reasonNote}`}
          </p>
        </div>
        <Pill tone={h.open ? "wait" : "plain"}>{h.statusLabel}</Pill>
      </div>
      <div className="split ticket-split">
        <div className="stack">
          <div className="card">
            <dl className="details">
              <div>
                <dt>Payout held</dt>
                <dd>{rs(h.amount)}</dd>
              </div>
              <div>
                <dt>DSA</dt>
                <dd>
                  {h.dsaName ?? "—"} {h.dsaCode && <span className="tag">{h.dsaCode}</span>}
                </dd>
              </div>
              <div>
                <dt>On hold since</dt>
                <dd className={h.open && h.ageDays > 30 ? "late" : ""}>
                  {day(h.heldSince)} ({ago(h.ageDays)})
                </dd>
              </div>
              <div>
                <dt>Owner</dt>
                <dd>{h.owner ?? <span className="late">No owner</span>}</dd>
              </div>
              <div>
                <dt>Next action</dt>
                <dd className={h.nextActionLate ? "late" : ""}>
                  {h.nextAction || "—"}
                  {h.nextActionDue && ` · by ${day(h.nextActionDue)}`}
                </dd>
              </div>
              <div>
                <dt>Evidence</dt>
                <dd>{h.evidence || <span className="late">None given</span>}</dd>
              </div>
              {h.releaseRef && (
                <div>
                  <dt>Release reference</dt>
                  <dd className="mono">{h.releaseRef}</dd>
                </div>
              )}
              {h.recoveryAmount != null && (
                <div>
                  <dt>Recovered</dt>
                  <dd>{rs(h.recoveryAmount)}</dd>
                </div>
              )}
              {h.closedAt && (
                <div>
                  <dt>Cleared</dt>
                  <dd>{fmtTime(h.closedAt)}</dd>
                </div>
              )}
            </dl>
          </div>
          <Tickets rows={r.tickets} title="Tickets about this case" />
          {r.mis.length > 0 && (
            <div className="card stack-sm">
              <h3>Missing MIS for this LAN</h3>
              {r.mis.map((m) => (
                <button key={m._id} className="row" onClick={() => go(`#registers:mis:${m._id}`)}>
                  <span>
                    <span className="mono small">{m.no}</span> {m.bank}
                  </span>
                  <Pill tone={m.missing ? "wait" : "ok"}>{m.statusLabel}</Pill>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="stack">
          {r.can.edit && !form && (
            <div className="actions start">
              <button className="btn" onClick={() => setForm("note")}>
                Add an update
              </button>
              <button className="btn" onClick={() => setForm("edit")}>
                Edit
              </button>
              {h.status === "on_hold" && (
                <button className="btn" onClick={() => setForm("release_requested")}>
                  Ask for release
                </button>
              )}
              {h.open && (
                <button className="btn primary" onClick={() => setForm("released")}>
                  Released
                </button>
              )}
              {h.open && (
                <button className="btn" onClick={() => setForm("recovered")}>
                  Recovered
                </button>
              )}
              {h.open && (
                <button className="btn ghost danger-text" onClick={() => setForm("cancelled")}>
                  Take off the register
                </button>
              )}
              {!h.open && (
                <button className="btn ghost" onClick={() => setForm("reopen")}>
                  Back on hold
                </button>
              )}
            </div>
          )}
          {form === "edit" && opts && <HoldForm opts={opts} hold={h} onDone={done} />}
          {form === "note" && <ActionForm title="Add an update" label="Update" submit="Add" onSubmit={send("note")} onDone={done} />}
          {form === "release_requested" && (
            <ActionForm title="Ask for release" label="Who was asked, and on what basis" optional submit="Mark release asked for" onSubmit={send("release_requested")} onDone={done} />
          )}
          {form === "released" && (
            <ActionForm
              title="Released"
              extra={
                <label>
                  Release reference: the UTR, or the approval
                  <input value={ref} onChange={(e) => setRef(e.target.value)} />
                </label>
              }
              label="Note"
              optional
              submit="Mark released"
              onSubmit={send("released")}
              onDone={done}
            />
          )}
          {form === "recovered" && (
            <ActionForm
              title="Recovered"
              extra={
                <>
                  <label>
                    Amount recovered (₹)
                    <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </label>
                  <label>
                    Reference <span className="muted">(optional)</span>
                    <input value={ref} onChange={(e) => setRef(e.target.value)} />
                  </label>
                </>
              }
              label="Note"
              optional
              submit="Mark recovered"
              onSubmit={send("recovered")}
              onDone={done}
            />
          )}
          {form === "cancelled" && <ActionForm title="Take off the register" label="Why (e.g. added by mistake)" submit="Take it off" onSubmit={send("cancelled")} onDone={done} />}
          {form === "reopen" && <ActionForm title="Back on hold" label="Why" submit="Put it back on hold" onSubmit={send("reopen")} onDone={done} />}
          <History log={r.log} />
        </div>
      </div>
    </section>
  );
}

function MisList({ opts }: { opts?: Options }) {
  const [view, setView] = useState<"missing" | "closed" | "all">("missing");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const r = useQuery(api.mis.list, { view, search });
  return (
    <>
      {r && (
        <div className="tiles">
          <Tile label="Cases without MIS" value={String(r.summary.missing)} />
          <Tile label="Payout waiting" value={rs(r.summary.impact)} />
          <Tile label="No follow-up in 3 days" value={String(r.summary.stale)} tone={r.summary.stale ? "bad" : ""} />
        </div>
      )}
      {r && r.summary.byBank.length > 0 && (
        <p className="muted small">
          By bank: {r.summary.byBank.map((b) => `${b.bank} ${b.cases}${b.impact ? ` (${rs(b.impact)})` : ""}`).join(" · ")}
        </p>
      )}
      <ListBar
        views={[
          ["missing", "Missing"],
          ["closed", "Received"],
          ["all", "All"],
        ]}
        view={view}
        setView={setView}
        search={search}
        setSearch={setSearch}
        placeholder="LAN, DSA code, bank or MIS000012"
        add={
          opts?.canEditRegisters &&
          !adding && (
            <button className="btn primary" onClick={() => setAdding(true)}>
              Add a case
            </button>
          )
        }
      />
      {adding && opts && <MisForm opts={opts} onDone={(id) => (setAdding(false), id && go(`#registers:mis:${id}`))} />}
      {r === undefined ? (
        <Empty>Loading…</Empty>
      ) : r.rows.length === 0 ? (
        <Empty>{search ? "Nothing matches." : view === "missing" ? "No cases waiting for MIS." : "None yet."}</Empty>
      ) : (
        <div className="tbl-wrap card">
          <table className="tbl clickable">
            <thead>
              <tr>
                <th>Entry</th>
                <th>Case</th>
                <th>DSA</th>
                <th>Disbursed</th>
                <th>First asked</th>
                <th>Bank SPOC</th>
                <th>Last follow-up</th>
                <th>Payout waiting</th>
                <th>Owner</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((m) => (
                <tr key={m._id} onClick={() => go(`#registers:mis:${m._id}`)}>
                  <td className="mono small">{m.no}</td>
                  <td className="small">
                    <span className="mono">{m.lan}</span>
                    <br />
                    {m.bank}
                  </td>
                  <td className="small">
                    {m.dsaName ?? "—"}
                    {m.dsaCode && <span className="tag">{m.dsaCode}</span>}
                  </td>
                  <td className="small">{day(m.disbursedOn)}</td>
                  <td className={`small ${m.missing && m.ageDays > 15 ? "late" : ""}`}>
                    {day(m.firstRequestedOn)}
                    {m.missing && <div>{ago(m.ageDays)} ago</div>}
                  </td>
                  <td className="small">{m.bankSpoc || "—"}</td>
                  <td className={`small ${m.stale ? "late" : ""}`}>
                    {m.lastFollowupAt ? fmtTime(m.lastFollowupAt) : "Never"}
                    {m.followups > 0 && <div className="muted">{m.followups} in all</div>}
                  </td>
                  <td>{rs(m.payoutImpact)}</td>
                  <td className="small">{m.owner ?? <span className="late">No owner</span>}</td>
                  <td>
                    <Pill tone={m.missing ? "wait" : m.status === "received" ? "ok" : "plain"}>{m.statusLabel}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

type MisFields = {
  bank: string; lan: string; dsaCode: string; dsaName: string; disbursedOn: string; firstRequestedOn: string; bankSpoc: string; payoutImpact: string;
  impactNote: string; ownerId: string;
};

function MisForm({ opts, mis, prefill, ticketId, onDone }: { opts: Options; mis?: Mis; prefill?: Partial<MisFields>; ticketId?: string; onDone: (id?: string) => void }) {
  const save = useMutation(api.mis.save);
  const [f, setF] = useState<MisFields>({
    bank: mis?.bank ?? prefill?.bank ?? "",
    lan: mis?.lan ?? prefill?.lan ?? "",
    dsaCode: mis?.dsaCode ?? prefill?.dsaCode ?? "",
    dsaName: mis?.dsaName ?? prefill?.dsaName ?? "",
    disbursedOn: mis?.disbursedOn ?? prefill?.disbursedOn ?? "",
    firstRequestedOn: mis?.firstRequestedOn ?? opts.today,
    bankSpoc: mis?.bankSpoc ?? "",
    payoutImpact: mis?.payoutImpact != null ? String(mis.payoutImpact) : (prefill?.payoutImpact ?? ""),
    impactNote: mis?.impactNote ?? "",
    ownerId: mis?.ownerId ?? "",
  });
  const [err, setErr] = useState("");
  const set = (k: keyof MisFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="card stack-sm rate form-narrow">
      <h3>{mis ? `Edit ${mis.no}` : "Add a case without MIS"}</h3>
      <div className="detail-row">
        <label>
          Bank
          <input value={f.bank} onChange={set("bank")} />
        </label>
        <label>
          LAN
          <input value={f.lan} onChange={set("lan")} />
        </label>
      </div>
      <div className="detail-row">
        <label>
          DSA code <span className="muted">(optional)</span>
          <input value={f.dsaCode} onChange={set("dsaCode")} />
        </label>
        <label>
          DSA name <span className="muted">(optional)</span>
          <input value={f.dsaName} onChange={set("dsaName")} />
        </label>
      </div>
      <div className="detail-row">
        <label>
          Disbursed on <span className="muted">(optional)</span>
          <input type="date" max={opts.today} value={f.disbursedOn} onChange={set("disbursedOn")} />
        </label>
        <label>
          MIS first asked of the bank on
          <input type="date" max={opts.today} value={f.firstRequestedOn} onChange={set("firstRequestedOn")} />
        </label>
      </div>
      <label>
        Bank SPOC <span className="muted">(name, and how to reach them)</span>
        <input value={f.bankSpoc} onChange={set("bankSpoc")} />
      </label>
      <div className="detail-row">
        <label>
          Payout waiting (₹) <span className="muted">(optional)</span>
          <input inputMode="decimal" value={f.payoutImpact} onChange={set("payoutImpact")} />
        </label>
        <label>
          What's held up <span className="muted">(optional)</span>
          <input value={f.impactNote} placeholder="Invoice can't be raised" onChange={set("impactNote")} />
        </label>
      </div>
      <label>
        Owner
        <select value={f.ownerId} onChange={set("ownerId")}>
          <option value="">Not yet</option>
          {opts.owners.map((o) => (
            <option key={o._id} value={o._id}>
              {o.name} ({TEAM_LABEL[o.team as TicketTeam] ?? o.team})
            </option>
          ))}
        </select>
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!f.lan.trim() || !f.bank.trim() || !f.firstRequestedOn}
          onClick={async () => {
            setErr("");
            try {
              const r = await save({ ...f, id: mis?._id, payoutImpact: f.payoutImpact.trim() || null, ticketId });
              onDone(r.id);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {mis ? "Save" : "Add to the register"}
        </button>
        <button className="btn ghost" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function MisDetail({ id, opts }: { id: string; opts?: Options }) {
  const r = useQuery(api.mis.get, { id });
  const act = useMutation(api.mis.action);
  const [form, setForm] = useState<"" | "edit" | "followup" | "note" | "received" | "not_needed" | "reopen">("");
  if (r === undefined) return <Empty>Loading…</Empty>;
  if (r === null) return <Empty>Entry not found.</Empty>;
  const m = r.mis;
  const done = () => setForm("");
  const send = (action: Exclude<typeof form, "" | "edit">) => (body: string) => act({ id, action, body });
  const waitingHolds = r.holds.filter((h) => h.open && h.reason === "missing_mis").length;
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#registers:mis")}>
        ← Missing MIS
      </button>
      <div className="bar">
        <div>
          <div className="mono small muted">{m.no}</div>
          <h1>
            LAN {m.lan}, {m.bank}
          </h1>
          <p className="muted">
            {m.missing ? `Asked of the bank ${ago(m.ageDays)} ago` : `${m.statusLabel}${m.closedAt ? ` on ${fmtTime(m.closedAt)}` : ""}`}
            {m.sinceDisbursal !== null && ` · disbursed ${ago(m.sinceDisbursal)} ago`}
          </p>
        </div>
        <Pill tone={m.missing ? "wait" : m.status === "received" ? "ok" : "plain"}>{m.statusLabel}</Pill>
      </div>
      <div className="split ticket-split">
        <div className="stack">
          <div className="card">
            <dl className="details">
              <div>
                <dt>DSA</dt>
                <dd>
                  {m.dsaName ?? "—"} {m.dsaCode && <span className="tag">{m.dsaCode}</span>}
                </dd>
              </div>
              <div>
                <dt>Disbursed on</dt>
                <dd>{day(m.disbursedOn)}</dd>
              </div>
              <div>
                <dt>First asked</dt>
                <dd>{day(m.firstRequestedOn)}</dd>
              </div>
              <div>
                <dt>Bank SPOC</dt>
                <dd>{m.bankSpoc || "—"}</dd>
              </div>
              <div>
                <dt>Last follow-up</dt>
                <dd className={m.stale ? "late" : ""}>
                  {m.lastFollowupAt ? fmtTime(m.lastFollowupAt) : "Never"} ({m.followups} in all)
                </dd>
              </div>
              <div>
                <dt>Payout waiting</dt>
                <dd>
                  {rs(m.payoutImpact)}
                  {m.impactNote && <span className="muted"> · {m.impactNote}</span>}
                </dd>
              </div>
              <div>
                <dt>Owner</dt>
                <dd>{m.owner ?? <span className="late">No owner</span>}</dd>
              </div>
            </dl>
          </div>
          <Tickets rows={r.tickets} title="Tickets about this case" />
          {r.holds.length > 0 && (
            <div className="card stack-sm">
              <h3>Holds on this LAN</h3>
              {r.holds.map((h) => (
                <button key={h._id} className="row" onClick={() => go(`#registers:hold:${h._id}`)}>
                  <span>
                    <span className="mono small">{h.no}</span> {h.reasonLabel} · {rs(h.amount)}
                  </span>
                  <Pill tone={h.open ? "wait" : "plain"}>{h.statusLabel}</Pill>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="stack">
          {r.can.edit && !form && (
            <div className="actions start">
              {m.missing && (
                <button className="btn primary" onClick={() => setForm("followup")}>
                  Log a follow-up
                </button>
              )}
              <button className="btn" onClick={() => setForm("note")}>
                Add an update
              </button>
              <button className="btn" onClick={() => setForm("edit")}>
                Edit
              </button>
              {m.missing && (
                <button className="btn" onClick={() => setForm("received")}>
                  MIS received
                </button>
              )}
              {m.missing && (
                <button className="btn ghost" onClick={() => setForm("not_needed")}>
                  Not needed
                </button>
              )}
              {!m.missing && (
                <button className="btn ghost" onClick={() => setForm("reopen")}>
                  Missing again
                </button>
              )}
            </div>
          )}
          {form === "edit" && opts && <MisForm opts={opts} mis={m} onDone={done} />}
          {form === "followup" && <ActionForm title="Log a follow-up" label="Who you followed up with, and what they said" submit="Log it" onSubmit={send("followup")} onDone={done} />}
          {form === "note" && <ActionForm title="Add an update" label="Update" submit="Add" onSubmit={send("note")} onDone={done} />}
          {form === "received" && (
            <ActionForm
              title="MIS received"
              hint={waitingHolds ? `The owners of ${waitingHolds} hold${waitingHolds === 1 ? "" : "s"} waiting on this MIS are told it can be cleared.` : undefined}
              label="Note"
              optional
              submit="Mark received"
              onSubmit={send("received")}
              onDone={done}
            />
          )}
          {form === "not_needed" && <ActionForm title="Not needed" label="Why" submit="Mark not needed" onSubmit={send("not_needed")} onDone={done} />}
          {form === "reopen" && <ActionForm title="Missing again" label="Why" submit="Mark missing" onSubmit={send("reopen")} onDone={done} />}
          <History log={r.log} />
        </div>
      </div>
    </section>
  );
}

// ---------- On a ticket ----------

/** The ticket's incident (link, unlink, open one) and the register entries for its LAN (add from the ticket). */
export function TicketControls({ id }: { id: string }) {
  const r = useQuery(api.registers.forTicket, { id });
  const opts = useQuery(api.registers.options);
  const linkIt = useMutation(api.incidents.link);
  const [pick, setPick] = useState("");
  const [form, setForm] = useState<"" | "incident" | "hold" | "mis">("");
  const [err, setErr] = useState("");
  if (!r) return null;
  const nothing = !r.incident && !r.holds.length && !r.mis.length && !r.can.link && !r.can.editRegisters && !r.bankPage && !r.tracker.length;
  if (nothing) return null;
  const p = r.prefill;
  const link = async (incidentId: string | null) => {
    setErr("");
    try {
      await linkIt({ ticketId: id, incidentId });
      setPick("");
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <>
      <div className="card stack-sm">
        <h3>Incident</h3>
        {r.incident ? (
          <>
            <button className="row" onClick={() => go(`#incidents:${r.incident!._id}`)}>
              <span>
                <span className="mono small">{r.incident.no}</span> {r.incident.affects}: {r.incident.title}
              </span>
              <span className="pills">
                <Pill tone={INCIDENT_STATUS[r.incident.status][1]}>{INCIDENT_STATUS[r.incident.status][0]}</Pill>
              </span>
            </button>
            {r.incident.workaround && (r.incident.status === "open" || r.incident.status === "workaround") && (
              <p className="small">
                <span className="muted">Workaround:</span> {r.incident.workaround}
              </p>
            )}
            {r.can.link && (
              <button className="btn ghost small" onClick={() => void link(null)}>
                Unlink
              </button>
            )}
          </>
        ) : r.can.link ? (
          <>
            <p className="muted small">Part of a wider outage? Link it, and it's resolved with the others when the outage is fixed.</p>
            {r.openIncidents.length > 0 && (
              <div className="assign">
                <select value={pick} aria-label="Open incident" onChange={(e) => setPick(e.target.value)}>
                  <option value="">Pick an open incident</option>
                  {r.openIncidents.map((i) => (
                    <option key={i._id} value={i._id}>
                      {i.label}
                    </option>
                  ))}
                </select>
                <button className="btn" disabled={!pick} onClick={() => void link(pick)}>
                  Link
                </button>
              </div>
            )}
            {r.can.openIncident && form !== "incident" && (
              <button className="btn ghost small" onClick={() => setForm("incident")}>
                Open a new incident
              </button>
            )}
          </>
        ) : (
          <p className="muted small">Not linked to an incident.</p>
        )}
        {err && <div className="alert">{err}</div>}
      </div>
      {form === "incident" && opts && <IncidentForm opts={opts} ticketId={id} onDone={() => setForm("")} />}
      {(r.holds.length > 0 || r.mis.length > 0 || r.can.editRegisters) && (
        <div className="card stack-sm">
          <h3>Registers</h3>
          {r.holds.map((h) => (
            <button key={h._id} className="row" onClick={() => go(`#registers:hold:${h._id}`)}>
              <span>
                <span className="mono small">{h.no}</span> On hold: {h.reasonLabel} · {rs(h.amount)}
              </span>
              <span className="pills">
                <Pill tone={h.open ? "wait" : "plain"}>{h.statusLabel}</Pill>
                {h.open && <span className="muted small">{ago(h.ageDays)}</span>}
              </span>
            </button>
          ))}
          {r.mis.map((m) => (
            <button key={m._id} className="row" onClick={() => go(`#registers:mis:${m._id}`)}>
              <span>
                <span className="mono small">{m.no}</span> MIS from {m.bank}
              </span>
              <span className="pills">
                <Pill tone={m.missing ? "wait" : "ok"}>{m.statusLabel}</Pill>
                {m.missing && <span className="muted small">asked {ago(m.ageDays)} ago</span>}
              </span>
            </button>
          ))}
          {!r.holds.length && !r.mis.length && <p className="muted small">{p.lan ? `Nothing in the registers for LAN ${p.lan}.` : "No LAN on this ticket."}</p>}
          {r.can.editRegisters && !form && (
            <div className="actions start">
              <button className="btn ghost small" onClick={() => setForm("hold")}>
                Add to the Hold register
              </button>
              <button className="btn ghost small" onClick={() => setForm("mis")}>
                Add to Missing MIS
              </button>
            </div>
          )}
        </div>
      )}
      {(r.bankPage || r.tracker.length > 0) && (
        <div className="card stack-sm">
          <h3>Bank</h3>
          {r.bankPage && (
            <button className="row" onClick={() => go(`#banks:${r.bankPage!._id}`)}>
              <span>Bank rules: {r.bankPage.bank}</span>
              <span className="muted small">version {r.bankPage.version}</span>
            </button>
          )}
          {r.tracker.map((c) => (
            <button key={c._id} className="row" onClick={() => go(`#collections:${c._id}`)}>
              <span>
                Invoice to {c.bank} for {c.monthLabel}
                {c.invoiceNo && <span className="mono small"> {c.invoiceNo}</span>}
              </span>
              <Pill tone={c.status === "received" ? "ok" : c.overdue ? "bad" : "wait"}>{c.statusLabel}</Pill>
            </button>
          ))}
        </div>
      )}
      {form === "hold" && opts && (
        <HoldForm
          opts={opts}
          ticketId={id}
          prefill={{ lan: p.lan, bank: p.bank, dsaCode: p.dsaCode, dsaName: p.dsaName, amount: p.amount != null ? String(p.amount) : "", heldSince: p.caseDate || undefined }}
          onDone={() => setForm("")}
        />
      )}
      {form === "mis" && opts && (
        <MisForm
          opts={opts}
          ticketId={id}
          prefill={{ lan: p.lan, bank: p.bank, dsaCode: p.dsaCode, dsaName: p.dsaName, disbursedOn: p.caseDate || undefined, payoutImpact: p.amount != null ? String(p.amount) : "" }}
          onDone={() => setForm("")}
        />
      )}
    </>
  );
}
