import { useEffect, useMemo, useState } from "react";
import { api, fileHeaders, useMutation, useQuery, type Id } from "../nb360/data";
import { DETAIL_CHECKLIST, TEAM_LABEL, type TicketTeam, atIst } from "../nb360/ticketRules";
import { Avatar, Empty, Pill, errText, fmtDate, fmtDeadline, fmtTime } from "../shared/ui";
import { FileList, FilePicker, type FileRef, type Uploaded } from "../shared/files";
import { INDIA_CITIES } from "../shared/indiaCities";

type View = "inbox" | "raised" | "mine" | "all";
type Sort = "deadline" | "updated" | "created";

/** The ticket id in the address (#tickets:<id>), so notifications can open a ticket. */
function useTicketFromHash() {
  const read = () => {
    const [tab, id] = location.hash.slice(1).split(":");
    return tab === "tickets" && id ? (id as Id<"tickets">) : null;
  };
  const [id, setId] = useState(read);
  useEffect(() => {
    const on = () => setId(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const open = (next: Id<"tickets"> | null) => {
    history.replaceState(null, "", next ? `#tickets:${next}` : "#tickets");
    setId(next);
  };
  return [id, open] as const;
}

export function Tickets({ teams, seeAll }: { teams: TicketTeam[]; seeAll: boolean }) {
  const [view, setView] = useState<View>(teams.length ? "inbox" : "all");
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [sort, setSort] = useState<Sort>("deadline");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [ticketId, openTicket] = useTicketFromHash();
  const [raising, setRaising] = useState<{ parentId?: Id<"tickets"> } | null>(null);
  const [askingDsa, setAskingDsa] = useState(false);
  const data = useQuery(api.tickets.list, { view, status, search: query || undefined, sort, page, pageSize });
  const counts = useQuery(api.tickets.counts, {});

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const t = setTimeout(() => (setQuery(search.trim()), setPage(1)), 250);
    return () => clearTimeout(t);
  }, [search]);
  const pick = <T,>(set: (v: T) => void) => (v: T) => (set(v), setPage(1));

  if (askingDsa) {
    return (
      <AskDsaForm
        onDone={(id) => {
          setAskingDsa(false);
          if (id) openTicket(id);
        }}
      />
    );
  }
  if (raising) {
    return (
      <RaiseForm
        parentId={raising.parentId}
        onDone={(id) => {
          setRaising(null);
          if (id) openTicket(id);
        }}
      />
    );
  }
  if (ticketId) {
    return <TicketView id={ticketId} onBack={() => openTicket(null)} onOpen={openTicket} onPassOn={(parentId) => setRaising({ parentId })} />;
  }

  const views: { id: View; label: string; show: boolean }[] = [
    { id: "inbox", label: "To us", show: teams.length > 0 },
    { id: "mine", label: "Assigned to me", show: teams.length > 0 },
    { id: "raised", label: "Raised by us", show: teams.length > 0 },
    { id: "all", label: "All tickets", show: seeAll },
  ];
  const tiles = counts
    ? [
        { label: teams.length ? "Open, to us" : "Open", value: teams.length ? counts.inbox : counts.open, go: () => (pick(setView)(teams.length ? "inbox" : "all"), setStatus("open")) },
        { label: "Overdue", value: counts.overdue, tone: counts.overdue ? "bad" : "", go: () => (setSort("deadline"), setStatus("open")) },
        ...(teams.length
          ? [
              { label: "Waiting on my team", value: counts.waitingOnMe, tone: counts.waitingOnMe ? "wait" : "", go: () => setStatus("open") },
              { label: "Assigned to me", value: counts.mine, go: () => (pick(setView)("mine"), setStatus("open")) },
            ]
          : []),
      ]
    : [];

  return (
    <section className="stack">
      <div className="bar">
        <div>
          <h1>Tickets</h1>
          <p className="muted">Queries between CRM, Payouts, Banking Alliance and Collections, and DSA queries (DSAT) from VH360.</p>
        </div>
        <div className="actions">
          <input
            className="search"
            type="search"
            placeholder="Search NBLT000012, LAN ID, partner CRM ID…"
            aria-label="Search tickets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {teams.includes("crm") && (
            <button className="btn" onClick={() => setAskingDsa(true)}>
              Ask a DSA
            </button>
          )}
          {teams.length > 0 && (
            <button className="btn primary" onClick={() => setRaising({})}>
              Raise a ticket
            </button>
          )}
        </div>
      </div>

      {tiles.length > 0 && (
        <div className="tiles">
          {tiles.map((t) => (
            <button key={t.label} className={`tile ${t.tone ?? ""}`} onClick={t.go}>
              <span className="tile-label">{t.label}</span>
              <span className="tile-value">{t.value}</span>
            </button>
          ))}
        </div>
      )}

      <div className="chips">
        {views
          .filter((v) => v.show)
          .map((v) => (
            <button key={v.id} className={view === v.id ? "chip on" : "chip"} onClick={() => pick(setView)(v.id)}>
              {v.label}
            </button>
          ))}
        <span className="chip-gap" />
        {query ? (
          <span className="muted small">Searching open and closed tickets</span>
        ) : (
          (["open", "closed"] as const).map((s) => (
            <button key={s} className={status === s ? "chip on" : "chip"} onClick={() => pick(setStatus)(s)}>
              {s === "open" ? "Open" : "Closed"}
            </button>
          ))
        )}
        <label className="inline">
          Sort
          <select value={sort} onChange={(e) => pick(setSort)(e.target.value as Sort)}>
            <option value="deadline">Deadline (overdue first)</option>
            <option value="updated">Last updated</option>
            <option value="created">Newest raised</option>
          </select>
        </label>
      </div>

      {data === undefined ? (
        <Empty>Loading…</Empty>
      ) : data.total === 0 ? (
        <Empty>{query ? `No ticket matches “${query}”.` : status === "open" ? "No open tickets here." : "No closed tickets yet."}</Empty>
      ) : (
        <>
          <div className="tbl-wrap card">
            <table className="tbl clickable">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Query</th>
                  <th>Between</th>
                  <th>Assignee</th>
                  <th>Raised</th>
                  <th>Updated</th>
                  <th>Deadline</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((t) => (
                  <tr key={t._id} onClick={() => openTicket(t._id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && openTicket(t._id)}>
                    <td>
                      <strong className="mono">{t.no}</strong> {t.subject}
                      <div className="muted small">
                        by{" "}
                        <span className="person">
                          <Avatar name={t.raiserName} url={t.raiserImage} size={16} />
                          {t.raiserName}
                        </span>
                        {t.partnerCrmId && <span className="tag">{t.partnerCrmId}</span>}
                      </div>
                    </td>
                    <td className="small">{t.category}</td>
                    <td className="small">
                      {TEAM_LABEL[t.fromTeam]} → {TEAM_LABEL[t.toTeam]}
                    </td>
                    <td className="small">
                      {t.assigneeName ? (
                        <span className="person">
                          <Avatar name={t.assigneeName} url={t.assigneeImage} size={18} />
                          {t.assigneeName}
                        </span>
                      ) : (
                        <span className="muted">Not picked up</span>
                      )}
                    </td>
                    <td className="small">{fmtDate(t.createdAt)}</td>
                    <td className="small">{fmtDate(t.lastActivityAt)}</td>
                    <td className="small">
                      <span className={t.overdue ? "late" : ""}>{fmtDeadline(t.deadline)}</span>
                    </td>
                    <td className="pills">
                      {t.status === "closed" ? (
                        <>
                          <Pill tone="plain">Closed</Pill>
                          {t.rating && (
                            <span className="small muted">
                              TAT {t.rating.tat}/5 · Q {t.rating.quality}/5
                            </span>
                          )}
                        </>
                      ) : (
                        <Pill tone={t.waitingOn === "handler" ? "wait" : "ok"}>
                          Waiting on {t.waitingOn === "handler" ? TEAM_LABEL[t.toTeam] : TEAM_LABEL[t.fromTeam]}
                        </Pill>
                      )}
                      {t.overdue && <Pill tone="bad">Overdue</Pill>}
                      {t.escalated && <Pill tone="p0">Escalated</Pill>}
                      {t.openChildren > 0 && <Pill tone="plain">Passed on</Pill>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted small">
              {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of {data.total}
            </span>
            <button className="btn" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)} aria-label="Previous page">
              ‹
            </button>
            <span className="small">
              Page {data.page} of {data.pages}
            </span>
            <button className="btn" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)} aria-label="Next page">
              ›
            </button>
            <label className="inline">
              Per page
              <select value={pageSize} onChange={(e) => pick(setPageSize)(Number(e.target.value))}>
                {[10, 25, 50, 100].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
    </section>
  );
}

// ---------- One ticket ----------

function TicketView({
  id,
  onBack,
  onOpen,
  onPassOn,
}: {
  id: Id<"tickets">;
  onBack: () => void;
  onOpen: (id: Id<"tickets">) => void;
  onPassOn: (parentId: Id<"tickets">) => void;
}) {
  const data = useQuery(api.tickets.get, { id });
  const reply = useMutation(api.tickets.reply);
  const assign = useMutation(api.tickets.assign);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [closing, setClosing] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [err, setErr] = useState("");

  if (data === undefined) return <Empty>Loading…</Empty>;
  if (data === null) {
    return (
      <section className="stack">
        <button className="btn ghost back" onClick={onBack}>
          ← All tickets
        </button>
        <Empty>This ticket doesn't exist, or isn't between your team and Payouts.</Empty>
      </section>
    );
  }
  const { ticket: t, messages, linked, me, assignable } = data;
  const setAssignee = async (personId?: Id<"people">) => {
    setErr("");
    try {
      await assign({ id, personId });
    } catch (e) {
      setErr(errText(e));
    }
  };

  return (
    <section className="stack">
      <button className="btn ghost back" onClick={onBack}>
        ← All tickets
      </button>
      <div className="bar">
        <div>
          <div className="muted small mono">{t.no}</div>
          <h1>{t.subject}</h1>
          <p className="muted">
            {TEAM_LABEL[t.fromTeam]} → {TEAM_LABEL[t.toTeam]} · {t.category}
            {t.caseType ? ` · ${t.caseType.toUpperCase()} case` : ""} · raised by {t.raiserName} on {fmtDate(t.createdAt)}
          </p>
        </div>
        <div className="pills">
          {t.status === "closed" ? (
            <Pill tone="plain">Closed</Pill>
          ) : (
            <Pill tone={t.waitingOn === "handler" ? "wait" : "ok"}>
              Waiting on {t.waitingOn === "handler" ? TEAM_LABEL[t.toTeam] : TEAM_LABEL[t.fromTeam]}
            </Pill>
          )}
          {t.overdue && <Pill tone="bad">Overdue</Pill>}
          {t.escalated && <Pill tone="p0">Escalated</Pill>}
        </div>
      </div>

      <div className="split ticket-split">
        <div className="stack">
          <div className="card stack-sm">
            <h3>Assignee</h3>
            {me.canAssign ? (
              <div className="assign">
                <select
                  aria-label="Assignee"
                  value={t.assigneeId ?? ""}
                  onChange={(e) => void setAssignee((e.target.value || undefined) as Id<"people"> | undefined)}
                >
                  <option value="">Not picked up</option>
                  {assignable.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {t.assigneeId !== me.id && (
                  <button className="btn" onClick={() => void setAssignee(me.id)}>
                    Pick it up
                  </button>
                )}
              </div>
            ) : (
              <p>
                {t.assigneeName ? (
                  <span className="person">
                    <Avatar name={t.assigneeName} url={t.assigneeImage} />
                    {t.assigneeName}
                  </span>
                ) : (
                  <span className="muted">Not picked up yet</span>
                )}
              </p>
            )}
            {t.outside && (
              <>
                <h3>{t.fromTeam === "dsa" ? "DSA" : "Asked of a DSA"}</h3>
                <dl className="details">
                  <div>
                    <dt>Name</dt>
                    <dd>{t.outside.dsaName}</dd>
                  </div>
                  <div>
                    <dt>DSA code</dt>
                    <dd className="mono">{t.outside.dsaCode}</dd>
                  </div>
                  <div>
                    <dt>Mobile</dt>
                    <dd>{t.outside.dsaMobile}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{t.outside.dsaEmail}</dd>
                  </div>
                  <div>
                    <dt>City</dt>
                    <dd>{t.outside.dsaCity}</dd>
                  </div>
                  <div>
                    <dt>VH</dt>
                    <dd>
                      {t.outside.vhName ?? "None"}
                      {t.outside.vhMobile && <span className="muted"> · {t.outside.vhMobile}</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>Reference</dt>
                    <dd className="mono">{t.outside.ref}</dd>
                  </div>
                </dl>
                <p className="muted small">
                  {t.fromTeam === "dsa"
                    ? `${t.outside.raisedVia === "vh" ? "Raised by the VH for the DSA" : "Raised by the DSA on their VH's help link"}. The DSA and VH see your replies, never internal notes.`
                    : "The DSA's VH answers in VH360, or the DSA does with the reference. They see your messages, never internal notes."}
                </p>
              </>
            )}
            {t.escalationReason && (
              <>
                <h3>Escalated</h3>
                <p className="late">{t.escalationReason}</p>
              </>
            )}
            <h3>Case details</h3>
            {t.details.length ? (
              <dl className="details">
                {t.details.map((d, i) => (
                  <div key={i}>
                    <dt>{d.label}</dt>
                    <dd>{d.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted small">None given.</p>
            )}
            <h3>Deadline</h3>
            <p className={t.overdue ? "late" : ""}>{fmtDeadline(t.deadline)}</p>
            {t.rating && (
              <>
                <h3>Rating</h3>
                <p>
                  TAT {t.rating.tat}/5 · Quality of resolution {t.rating.quality}/5
                  {t.rating.comment && <span className="muted"> · “{t.rating.comment}”</span>}
                </p>
              </>
            )}
          </div>
          {linked.length > 0 && (
            <div className="card stack-sm">
              <h3>Linked tickets</h3>
              {linked.map((l) => (
                <button key={l._id} className="row" onClick={() => onOpen(l._id)}>
                  <span>
                    <span className="mono small">{l.no}</span> {l.relation === "parent" ? "Passed on from" : "Passed on to"}{" "}
                    {l.relation === "parent" ? TEAM_LABEL[l.fromTeam] : TEAM_LABEL[l.toTeam]}: {l.subject}
                  </span>
                  <span className="pills">
                    <Pill tone={l.status === "closed" ? "plain" : "wait"}>{l.status === "closed" ? "Closed" : "Open"}</Pill>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card stack">
          <div className="thread">
            <Message who={t.raiserName} image={t.raiserImage} side="raiser" at={t.createdAt} body={t.description || "(no description)"} files={t.files} lead />
            {messages.map((m) =>
              m.kind === "message" ? (
                <Message key={m._id} who={m.authorName} image={m.authorImage} side={m.side} at={m._creationTime} body={m.body} files={m.files} />
              ) : (
                <div key={m._id} className="thread-note muted small">
                  {m.authorName}: {m.body} · {fmtTime(m._creationTime)}
                </div>
              ),
            )}
          </div>
          {err && <div className="alert">{err}</div>}
          {me.canReply && (
            <div className="stack-sm">
              <textarea
                rows={3}
                value={text}
                placeholder={me.side === "handler" ? `Reply to ${TEAM_LABEL[t.fromTeam]}` : `Reply to ${TEAM_LABEL[t.toTeam]}`}
                onChange={(e) => setText(e.target.value)}
              />
              {me.filesEnabled && <FilePicker value={files} onChange={setFiles} />}
              <div className="actions start">
                <button
                  className="btn primary"
                  disabled={!text.trim() && !files.length}
                  onClick={async () => {
                    setErr("");
                    try {
                      await reply({ id, body: text, files: files.map((f) => ({ id: f.id, claim: f.claim })) });
                      setText("");
                      setFiles([]);
                    } catch (e) {
                      setErr(errText(e));
                    }
                  }}
                >
                  Send
                </button>
                {me.canPassOn && (
                  <button className="btn" onClick={() => onPassOn(id)}>
                    Pass on to {me.passOnTo.join(" or ")}
                  </button>
                )}
                {me.canClose && (
                  <button className="btn" onClick={() => setClosing(true)}>
                    Close ticket
                  </button>
                )}
                {me.canEscalate && (
                  <button className="btn danger" onClick={() => setEscalating(true)}>
                    Escalate
                  </button>
                )}
              </div>
            </div>
          )}
          {closing && <CloseForm id={id} onDone={() => setClosing(false)} />}
          {escalating && <EscalateForm id={id} onDone={() => setEscalating(false)} />}
          {t.status === "open" && !me.canReply && <p className="muted small">You can read this ticket; only the two teams on it can reply.</p>}
        </div>
      </div>
    </section>
  );
}

function Message({
  who,
  image,
  side,
  at,
  body,
  files,
  lead,
}: {
  who: string;
  image: string | null;
  side: "raiser" | "handler";
  at: number;
  body: string;
  files?: FileRef[];
  lead?: boolean;
}) {
  return (
    <div className={`msg ${side}`}>
      <div className="muted small">
        <span className="person">
          <Avatar name={who} url={image} />
          <strong>{who}</strong>
        </span>{" "}
        · {fmtTime(at)}
        {lead ? " · raised the ticket" : ""}
      </div>
      <div className="msg-body">{body}</div>
      {files && <FileList files={files} headers={fileHeaders} />}
    </div>
  );
}

function Score({ label, value, onChange }: { label: string; value: number | null; onChange: (n: number) => void }) {
  return (
    <div className="score">
      <span>{label}</span>
      <div className="chips" role="radiogroup" aria-label={label}>
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button key={n} role="radio" aria-checked={value === n} className={value === n ? "chip on" : "chip"} onClick={() => onChange(n)}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

function EscalateForm({ id, onDone }: { id: Id<"tickets">; onDone: () => void }) {
  const escalate = useMutation(api.tickets.escalate);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>Escalate this ticket</h3>
      <p className="muted small">Shivankur Ghosh and Adityaman Patra are notified, with your reason. A ticket is escalated once.</p>
      <label>
        Why are you escalating?
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Partner payout blocked for a week" />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!reason.trim()}
          onClick={async () => {
            try {
              await escalate({ id, reason });
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Escalate
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function CloseForm({ id, onDone }: { id: Id<"tickets">; onDone: () => void }) {
  const close = useMutation(api.tickets.close);
  const [tat, setTat] = useState<number | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>Close and rate how it was handled</h3>
      <p className="muted small">0 is worst, 5 is best. Only you can close this ticket.</p>
      <Score label="Turnaround time (TAT)" value={tat} onChange={setTat} />
      <Score label="Quality of resolution" value={quality} onChange={setQuality} />
      <label>
        Comment (optional)
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={tat === null || quality === null}
          onClick={async () => {
            try {
              await close({ id, tat: tat!, quality: quality!, comment: comment || undefined });
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Close ticket
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------- Raise (or pass on) ----------

const isoDay = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10); // India date

function RaiseForm({ parentId, onDone }: { parentId?: Id<"tickets">; onDone: (id?: Id<"tickets">) => void }) {
  const options = useQuery(api.tickets.options);
  const parent = useQuery(api.tickets.get, parentId ? { id: parentId } : "skip");
  const create = useMutation(api.tickets.create);

  const [from, setFrom] = useState<TicketTeam | "">("");
  const [to, setTo] = useState<TicketTeam | "">("");
  const [category, setCategory] = useState("");
  const [otherText, setOtherText] = useState("");
  const [caseType, setCaseType] = useState<"" | "mis" | "spot">("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [checked, setChecked] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ label: string; value: string }[]>([]);
  const [deadline, setDeadline] = useState(isoDay(Date.now() + 2 * 86_400_000));
  const [deadlineTime, setDeadlineTime] = useState("18:00");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Passing on: start from the CRM ticket's subject and details.
  useEffect(() => {
    if (!parent) return;
    setSubject(parent.ticket.subject);
    setChecked(Object.fromEntries(parent.ticket.details.filter((d) => DETAIL_CHECKLIST.includes(d.label)).map((d) => [d.label, d.value])));
    setExtra(parent.ticket.details.filter((d) => !DETAIL_CHECKLIST.includes(d.label)));
    setDescription(parent.ticket.description);
    setFrom(parent.ticket.toTeam);
  }, [parent?.ticket._id]);

  const fromOpts = options ?? [];
  const fromTeam = from || (fromOpts.length === 1 ? fromOpts[0].from : "");
  // Passing on offers only the teams this ticket may go to next (e.g. a DSA ticket goes from CRM to Payouts).
  const passTo = parent?.me.passOnTo;
  const toOpts = (fromOpts.find((o) => o.from === fromTeam)?.to ?? []).filter((o) => !passTo || passTo.includes(o.label));
  const toTeam = to || (toOpts.length === 1 ? toOpts[0].to : "");
  const cats = useMemo(() => toOpts.find((o) => o.to === toTeam)?.categories ?? [], [toOpts, toTeam]);
  const cat = cats.find((c) => c.key === category);
  useEffect(() => {
    if (cat && "caseType" in cat && cat.caseType) setCaseType(cat.caseType);
  }, [cat?.key]);

  async function submit() {
    setErr("");
    if (!fromTeam || !toTeam) return setErr("Choose who the ticket is to.");
    if (!category) return setErr("Choose a query type.");
    setBusy(true);
    try {
      const details = [
        ...DETAIL_CHECKLIST.filter((l) => l in checked).map((l) => ({ label: l, value: checked[l] })),
        ...extra,
      ];
      const id = await create({
        fromTeam: fromTeam as TicketTeam,
        toTeam: toTeam as TicketTeam,
        category,
        otherText: category === "other" ? otherText : undefined,
        caseType: caseType || undefined,
        subject,
        description,
        details,
        deadline: atIst(deadline, deadlineTime || "23:59"),
        parentId,
      });
      onDone(id);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack form-narrow">
      <button className="btn ghost back" onClick={() => onDone()}>
        ← Cancel
      </button>
      <div>
        <h1>{parentId ? "Pass on a ticket" : "Raise a ticket"}</h1>
        {parent && (
          <p className="muted">
            From {parent.ticket.no} ({TEAM_LABEL[parent.ticket.fromTeam]}). {TEAM_LABEL[parent.ticket.fromTeam]} won't see this ticket; you relay the answer.
          </p>
        )}
      </div>
      <div className="card stack-sm">
        <div className="grid2">
          {fromOpts.length > 1 && !parentId && (
            <label>
              Raising as
              <select value={fromTeam} onChange={(e) => (setFrom(e.target.value as TicketTeam), setTo(""), setCategory(""))}>
                <option value="">Choose…</option>
                {fromOpts.map((o) => (
                  <option key={o.from} value={o.from}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            To
            {toOpts.length === 1 ? (
              <input value={toOpts[0].label} disabled />
            ) : (
              <select value={toTeam} onChange={(e) => (setTo(e.target.value as TicketTeam), setCategory(""))}>
                <option value="">Choose…</option>
                {toOpts.map((o) => (
                  <option key={o.to} value={o.to}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </label>
          <label>
            Query type
            <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={!toTeam}>
              <option value="">Choose…</option>
              {cats.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Case type
            <select value={caseType} onChange={(e) => setCaseType(e.target.value as "" | "mis" | "spot")}>
              <option value="">Not needed</option>
              <option value="mis">MIS</option>
              <option value="spot">Spot</option>
            </select>
          </label>
        </div>
        {category === "other" && (
          <label>
            Describe the issue
            <input value={otherText} onChange={(e) => setOtherText(e.target.value)} placeholder="What is this query about?" />
          </label>
        )}
        <label>
          Subject
          <input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </label>
        <label>
          Question
          <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </div>

      <div className="card stack-sm">
        <h3>Case details</h3>
        <p className="muted small">Tick what you are giving, then fill it in. Add anything else below.</p>
        {DETAIL_CHECKLIST.map((label) => (
          <div key={label} className="detail-row">
            <label className="check">
              <input
                type="checkbox"
                checked={label in checked}
                onChange={(e) => {
                  const next = { ...checked };
                  if (e.target.checked) next[label] = "";
                  else delete next[label];
                  setChecked(next);
                }}
              />
              {label}
            </label>
            {label in checked && (
              <input aria-label={label} value={checked[label]} onChange={(e) => setChecked({ ...checked, [label]: e.target.value })} />
            )}
          </div>
        ))}
        {extra.map((d, i) => (
          <div key={i} className="detail-row">
            <input
              aria-label="Detail name"
              placeholder="Detail"
              value={d.label}
              onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
            />
            <input
              aria-label="Value"
              placeholder="Value"
              value={d.value}
              onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            />
            <button className="btn ghost" aria-label="Remove detail" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <div>
          <button className="btn" onClick={() => setExtra([...extra, { label: "", value: "" }])}>
            + Add another detail
          </button>
        </div>
      </div>

      <div className="card stack-sm">
        <div className="deadline">
          <span>Answer needed by (date and time, India time)</span>
          <div className="actions start">
            <input type="date" aria-label="Due date" value={deadline} min={isoDay(Date.now())} onChange={(e) => setDeadline(e.target.value)} />
            <input type="time" aria-label="Due time" value={deadlineTime} step={900} onChange={(e) => setDeadlineTime(e.target.value)} />
          </div>
        </div>
        <p className="muted small">If the ticket is still open 3 days after this deadline, Shivankur Ghosh and Adityaman Patra are notified.</p>
      </div>

      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy} onClick={submit}>
          {parentId ? "Pass on" : "Raise ticket"}
        </button>
      </div>
    </section>
  );
}

/** CRM asks a DSA something (e.g. a missing document). It lands with the DSA's VH in VH360. */
function AskDsaForm({ onDone }: { onDone: (id?: Id<"tickets">) => void }) {
  const opts = useQuery(api.tickets.vhs);
  const ask = useMutation(api.tickets.askDsa);
  const [vhCode, setVhCode] = useState("");
  const [dsa, setDsa] = useState({ name: "", code: "", mobile: "", email: "", city: "" });
  const [category, setCategory] = useState("");
  const [otherText, setOtherText] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [deadline, setDeadline] = useState(isoDay(Date.now() + 2 * 86_400_000));
  const [deadlineTime, setDeadlineTime] = useState("18:00");
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const setD = (k: keyof typeof dsa) => (e: React.ChangeEvent<HTMLInputElement>) => setDsa({ ...dsa, [k]: e.target.value });

  async function submit() {
    setErr("");
    setBusy(true);
    try {
      const r = await ask({
        vhCode,
        dsa,
        category,
        otherText: category === "other" ? otherText : undefined,
        subject,
        description,
        deadline: atIst(deadline, deadlineTime || "23:59"),
        files: files.map((f) => ({ id: f.id, claim: f.claim })),
      });
      onDone(r.id);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  if (opts === undefined) return <Empty>Loading…</Empty>;
  return (
    <section className="stack form-narrow">
      <button className="btn ghost back" onClick={() => onDone()}>
        ← Cancel
      </button>
      <div>
        <h1>Ask a DSA</h1>
        <p className="muted">
          For something only the DSA can give, like a missing document. It goes to the DSA's VH in VH360, who answers or gets the DSA to,
          using the reference. You close it once you have what you need.
        </p>
      </div>
      {!opts?.vhs.length ? (
        <div className="alert">No VHs are set up yet. They come from the NB Referrals Vertical Heads list.</div>
      ) : (
        <>
          <div className="card stack-sm">
            <h3>The DSA</h3>
            <label>
              Their VH
              <select value={vhCode} onChange={(e) => setVhCode(e.target.value)}>
                <option value="">Choose…</option>
                {opts.vhs.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid2">
              <label>
                Name (as per PAN)
                <input value={dsa.name} onChange={setD("name")} maxLength={120} />
              </label>
              <label>
                DSA code (NBST ID)
                <input value={dsa.code} onChange={setD("code")} maxLength={40} />
              </label>
              <label>
                Mobile (FastPay)
                <input value={dsa.mobile} onChange={setD("mobile")} type="tel" inputMode="numeric" maxLength={10} />
              </label>
              <label>
                Email (FastPay)
                <input value={dsa.email} onChange={setD("email")} type="email" maxLength={180} />
              </label>
              <label>
                City
                <input value={dsa.city} onChange={setD("city")} list="india-cities-ask" maxLength={80} />
              </label>
            </div>
            <datalist id="india-cities-ask">
              {INDIA_CITIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="card stack-sm">
            <label>
              Query type
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Choose…</option>
                {opts.categories.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {category === "other" && (
              <label>
                Describe the issue
                <input value={otherText} onChange={(e) => setOtherText(e.target.value)} />
              </label>
            )}
            <label>
              Subject
              <input value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
            <label>
              Question
              <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            {opts.filesEnabled && <FilePicker value={files} onChange={setFiles} disabled={busy} />}
            <div className="deadline">
              <span>Answer needed by (date and time, India time)</span>
              <div className="actions start">
                <input type="date" aria-label="Due date" value={deadline} min={isoDay(Date.now())} onChange={(e) => setDeadline(e.target.value)} />
                <input type="time" aria-label="Due time" value={deadlineTime} step={900} onChange={(e) => setDeadlineTime(e.target.value)} />
              </div>
            </div>
          </div>
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button className="btn primary" disabled={busy} onClick={() => void submit()}>
              Send to the VH
            </button>
          </div>
        </>
      )}
    </section>
  );
}
