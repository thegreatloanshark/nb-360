/**
 * The Routing tab, for each answering team's admins (and super admins): how new tickets reach the team's people,
 * who is away, and the team's saved replies. CRM's "By the DSA's VH" rule is the VH-to-CRM mapping.
 * Every change is kept in the audit log.
 */
import { useEffect, useMemo, useState } from "react";
import { api, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, Pill, errText, fmtTime } from "../shared/ui";
import type { TicketTeam } from "./ticketRules";

type R = NonNullable<ResultOf<"routing.get">>;
type Mode = R["mode"];

const KEY_HEAD: Record<Exclude<Mode, "manual">, string> = { bank: "Bank", raiser: "Raised by", vh: "VH" };
const MODE_HELP: Record<Mode, string> = {
  manual: "New tickets wait in the team's queue. Anyone on the team, or you, picks them up or assigns them.",
  bank: "Each bank goes to one person. A bank with no rule, or a person who is away, goes to your queue.",
  raiser: "Each person who raises tickets to this team goes to one person here. Anyone else, or someone away, goes to your queue.",
  vh: "Each VH's DSAs go to one person. An unmapped VH, or someone away, goes to your queue.",
};

export function RoutingScreen({ first }: { first: TicketTeam }) {
  const [team, setTeam] = useState<TicketTeam>(first);
  const r = useQuery(api.routing.get, { team });
  if (r === undefined) return <p className="muted">Loading…</p>;
  return (
    <section className="stack">
      <div>
        <h1>Routing</h1>
        <p className="muted">How new tickets reach your team's people, who is away, and your team's saved replies. Every change is kept in the audit log.</p>
      </div>
      {r.teams.length > 1 && (
        <div className="chips" role="tablist" aria-label="Team">
          {r.teams.map((t) => (
            <button key={t.key} role="tab" aria-selected={t.key === team} className={t.key === team ? "chip on" : "chip"} onClick={() => setTeam(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <RuleCard key={`rule-${team}`} r={r} />
      <PeopleCard r={r} />
      <TemplatesCard key={`tpl-${team}`} team={team} />
    </section>
  );
}

function RuleCard({ r }: { r: R }) {
  const save = useMutation(api.routing.save);
  const [mode, setMode] = useState<Mode>(r.mode);
  const [rules, setRules] = useState<Record<string, string>>(r.rules);
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");
  const [newBank, setNewBank] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setMode(r.mode);
    setRules(r.rules);
  }, [r.mode, JSON.stringify(r.rules)]);

  const keys = mode === "manual" ? [] : r.keys[mode];
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    // Only this mode's keys count; rules saved for another mode are kept but not shown.
    return keys.filter((k) => !f || k.label.toLowerCase().includes(f));
  }, [keys, filter]);
  const mapped = keys.filter((k) => rules[k.key]).length;
  const awayIds = new Set(r.people.filter((p) => p.away).map((p) => p._id));
  const name = (id: string) => r.people.find((p) => p._id === id)?.name ?? "";

  return (
    <div className="card stack-sm">
      <h2>How new tickets arrive</h2>
      <div className="stack-sm" role="radiogroup" aria-label="Routing rule">
        {r.modes.map((m) => (
          <label key={m.key} style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: "normal" }}>
            <input type="radio" name="mode" checked={mode === m.key} onChange={() => setMode(m.key)} style={{ width: "auto" }} />
            {m.label}
          </label>
        ))}
      </div>
      <p className="muted small">{MODE_HELP[mode]}</p>
      {mode !== "manual" && (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input aria-label="Filter" placeholder={mode === "vh" ? "Find a VH…" : mode === "bank" ? "Find a bank…" : "Find a person…"} value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: "1 1 220px" }} />
            <span className="muted small">
              {mapped} of {keys.length} mapped
            </span>
          </div>
          {mode === "bank" && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input aria-label="Add a bank" placeholder="Add a bank not seen on a ticket yet" value={newBank} onChange={(e) => setNewBank(e.target.value)} style={{ flex: "1 1 220px" }} />
              <button
                className="btn"
                disabled={!newBank.trim()}
                onClick={() => {
                  const k = newBank.trim().replace(/\s+/g, " ").toLowerCase();
                  if (!r.keys.bank.some((b) => b.key === k)) r.keys.bank.push({ key: k, label: newBank.trim() });
                  setNewBank("");
                  setFilter("");
                }}
              >
                Add
              </button>
            </div>
          )}
          {keys.length === 0 ? (
            <Empty>{mode === "vh" ? "No VHs synced yet." : mode === "bank" ? "No banks on tickets yet. Add one above." : "Nobody raises to this team yet."}</Empty>
          ) : (
            <div className="scroll" style={{ maxHeight: 420, overflowY: "auto" }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{KEY_HEAD[mode]}</th>
                    <th>Goes to</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((k) => (
                    <tr key={k.key}>
                      <td>{k.label}</td>
                      <td>
                        <select aria-label={`${k.label} goes to`} value={rules[k.key] ?? ""} onChange={(e) => setRules({ ...rules, [k.key]: e.target.value })}>
                          <option value="">Team's queue</option>
                          {r.people.map((p) => (
                            <option key={p._id} value={p._id}>
                              {p.name}
                              {p.away ? " (away)" : ""}
                            </option>
                          ))}
                        </select>
                        {rules[k.key] && awayIds.has(rules[k.key]) && <div className="muted small">{name(rules[k.key])} is away: these go to your queue for now.</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="actions start" style={{ flexWrap: "wrap" }}>
        <input aria-label="Reason for the change" placeholder="Reason (optional, kept in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: "1 1 260px" }} />
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              // Keep only this mode's rules: switching modes starts that mode's mappings afresh.
              const valid = new Set(keys.map((k) => k.key));
              const out = Object.fromEntries(Object.entries(rules).filter(([k, v]) => v && valid.has(k)));
              const res = await save({ team: r.team, mode, rules: out, reason });
              setMsg({ ok: true, text: res.changed ? "Saved. New tickets follow this from now on." : "No change to save." });
              setReason("");
            } catch (e) {
              setMsg({ ok: false, text: errText(e) });
            } finally {
              setBusy(false);
            }
          }}
        >
          Save routing
        </button>
      </div>
      {msg && <p className={msg.ok ? "muted small" : "small"} style={msg.ok ? undefined : { color: "var(--red)" }}>{msg.text}</p>}
      <p className="muted small">
        Right now {r.queue} open ticket{r.queue === 1 ? " is" : "s are"} unassigned in this team's queue. Find them under Queue on the Tickets tab.
      </p>
    </div>
  );
}

function PeopleCard({ r }: { r: R }) {
  const setAway = useMutation(api.routing.setAway);
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm">
      <h2>People</h2>
      <p className="muted small">Someone away gets no new tickets; theirs go to your queue. Tickets already with them stay with them until you reassign.</p>
      {r.people.length === 0 ? (
        <Empty>Nobody is on this team in the NB360 sheet yet.</Empty>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>Name</th>
              <th>Open tickets</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {r.people.map((p) => (
              <tr key={p._id}>
                <td>{p.name}</td>
                <td>{p.open}</td>
                <td>
                  {p.away ? (
                    <>
                      <Pill tone="wait">Away</Pill> <span className="muted small">{[p.awayNote, p.awaySince ? `since ${fmtTime(p.awaySince)}` : ""].filter(Boolean).join(" · ")}</span>
                    </>
                  ) : (
                    <Pill tone="ok">Available</Pill>
                  )}
                </td>
                <td>
                  <button
                    className="btn small"
                    onClick={async () => {
                      setErr("");
                      try {
                        const note = p.away ? "" : (window.prompt(`Mark ${p.name} away. Note (optional), e.g. "On leave till Monday":`) ?? null);
                        if (note === null) return;
                        await setAway({ personId: p._id, away: !p.away, note });
                      } catch (e) {
                        setErr(errText(e));
                      }
                    }}
                  >
                    {p.away ? "Mark back" : "Mark away"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
    </div>
  );
}

function TemplatesCard({ team }: { team: TicketTeam }) {
  const t = useQuery(api.templates.list, { team });
  const save = useMutation(api.templates.save);
  const remove = useMutation(api.templates.remove);
  const [edit, setEdit] = useState<{ id?: string; title: string; body: string } | null>(null);
  const [err, setErr] = useState("");
  if (t === undefined) return null;
  return (
    <div className="card stack-sm">
      <h2>Saved replies</h2>
      <p className="muted small">Your team picks these in the reply box. Only admins edit them.</p>
      {t.rows.length === 0 && !edit && <Empty>No saved replies yet.</Empty>}
      {t.rows.map((x) =>
        edit?.id === x._id ? null : (
          <div key={x._id} className="stack-sm" style={{ borderTop: "1px solid var(--line, #e3e3e3)", paddingTop: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <b>{x.title}</b>
              <span className="actions">
                <button className="btn small" onClick={() => setEdit({ id: x._id, title: x.title, body: x.body })}>
                  Edit
                </button>
                <button
                  className="btn small"
                  onClick={async () => {
                    if (!window.confirm(`Delete "${x.title}"?`)) return;
                    try {
                      await remove({ id: x._id });
                    } catch (e) {
                      setErr(errText(e));
                    }
                  }}
                >
                  Delete
                </button>
              </span>
            </div>
            <div className="muted small" style={{ whiteSpace: "pre-wrap" }}>
              {x.body}
            </div>
            <div className="muted small">
              {x.editor ? `${x.editor}, ` : ""}
              {fmtTime(x.updatedAt)}
            </div>
          </div>
        ),
      )}
      {edit ? (
        <div className="stack-sm">
          <input aria-label="Title" placeholder="Title, e.g. Payout under process" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
          <textarea aria-label="Reply text" rows={5} placeholder="The reply your team will send" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
          <div className="actions start">
            <button
              className="btn primary"
              onClick={async () => {
                setErr("");
                try {
                  await save({ team, id: edit.id, title: edit.title, body: edit.body });
                  setEdit(null);
                } catch (e) {
                  setErr(errText(e));
                }
              }}
            >
              Save reply
            </button>
            <button className="btn" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button className="btn" onClick={() => setEdit({ title: "", body: "" })}>
            + Add a saved reply
          </button>
        </div>
      )}
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
    </div>
  );
}
