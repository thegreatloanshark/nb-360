import { useEffect, useMemo, useState } from "react";
import { api, fileHeaders, useMutation, useQuery, type Id } from "../nb360/data";
import {
  ANSWERING,
  CASE_FIELDS,
  DETAIL_CHECKLIST,
  TEAM_LABEL,
  type CaseField,
  type Priority,
  type TicketTeam,
  atIst,
} from "../nb360/ticketRules";
import { Avatar, Empty, Pill, errText, fmtDate, fmtDeadline, fmtTime } from "../shared/ui";
import { FileList, FilePicker, type FileRef, type Uploaded } from "../shared/files";
import { INDIA_CITIES } from "../shared/indiaCities";
import { TicketControls } from "../nb360/Registers";

type View = "inbox" | "raised" | "mine" | "all" | "queue";
type Sort = "deadline" | "updated" | "created" | "priority";
type Status = "open" | "resolved" | "closed" | "deleted";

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

export function Tickets({ teams, seeAll, cityScoped = false }: { teams: TicketTeam[]; seeAll: boolean; cityScoped?: boolean }) {
  const answers = teams.some((t) => ANSWERING.includes(t));
  const [view, setView] = useState<View>(answers ? "inbox" : teams.length ? "raised" : "all");
  const [status, setStatus] = useState<Exclude<Status, "deleted">>("open");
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
    { id: "inbox", label: "To us", show: answers },
    { id: "mine", label: "Assigned to me", show: answers },
    { id: "queue", label: "Queue", show: counts?.queue != null },
    { id: "raised", label: "Raised by us", show: teams.length > 0 },
    { id: "all", label: cityScoped ? "My locations" : "All tickets", show: seeAll },
  ];
  const tiles = counts
    ? [
        { label: answers ? "Open, to us" : "Open", value: answers ? counts.inbox : counts.open, go: () => (pick(setView)(answers ? "inbox" : teams.length ? "raised" : "all"), setStatus("open")) },
        { label: "Overdue", value: counts.overdue, tone: counts.overdue ? "bad" : "", go: () => (setSort("deadline"), setStatus("open")) },
        ...(teams.length
          ? [
              { label: "Waiting on my team", value: counts.waitingOnMe, tone: counts.waitingOnMe ? "wait" : "", go: () => setStatus("open") },
              ...(answers ? [{ label: "Assigned to me", value: counts.mine, go: () => (pick(setView)("mine"), setStatus("open")) }] : []),
              ...(counts.queue != null ? [{ label: "Unassigned, my teams", value: counts.queue, tone: counts.queue ? "wait" : "", go: () => (pick(setView)("queue"), setStatus("open")) }] : []),
              { label: "Resolved, to confirm", value: counts.toConfirm, tone: counts.toConfirm ? "wait" : "", go: () => (pick(setView)("raised"), setStatus("resolved")) },
            ]
          : []),
      ]
    : [];

  return (
    <section className="stack">
      <div className="bar">
        <div>
          <h1>Tickets</h1>
          <p className="muted">Queries between the ticket teams (NBLT), and DSA queries (DSAT) from VH360, under the 12 issue families.</p>
        </div>
        <div className="actions">
          <input
            className="search"
            type="search"
            placeholder="Search NBLT000012, LAN, invoice, DSA code…"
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
          (["open", "resolved", "closed"] as const).map((s) => (
            <button key={s} className={status === s ? "chip on" : "chip"} onClick={() => pick(setStatus)(s)}>
              {s === "open" ? "Open" : s === "resolved" ? "Resolved, to confirm" : "Closed"}
            </button>
          ))
        )}
        <label className="inline">
          Sort
          <select value={sort} onChange={(e) => pick(setSort)(e.target.value as Sort)}>
            <option value="deadline">Deadline (overdue first)</option>
            <option value="updated">Last updated</option>
            <option value="created">Newest raised</option>
            <option value="priority">Priority (P0 first)</option>
          </select>
        </label>
      </div>

      {data === undefined ? (
        <Empty>Loading…</Empty>
      ) : data.total === 0 ? (
        <Empty>{query ? `No ticket matches “${query}”.` : status === "open" ? "No open tickets here." : status === "resolved" ? "Nothing waiting for confirmation." : "No closed tickets yet."}</Empty>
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
                      <PriorityPill p={t.priority} /> <strong className="mono">{t.no}</strong> {t.subject}
                      <div className="muted small">
                        by{" "}
                        <span className="person">
                          <Avatar name={t.raiserName} url={t.raiserImage} size={16} />
                          {t.raiserName}
                        </span>
                        {t.partnerCrmId && <span className="tag">{t.partnerCrmId}</span>}
                        {t.lan && <span className="tag">LAN {t.lan}</span>}
                      </div>
                    </td>
                    <td className="small">
                      {t.family && <span className="mono muted">{t.family} </span>}
                      {t.category}
                    </td>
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
                      <StatusPills t={t} />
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
  const [form, setForm] = useState<"" | "resolve" | "reject" | "reopen" | "escalate" | "note" | "merge" | "delete">("");
  const [err, setErr] = useState("");
  const resolve = useMutation(api.tickets.resolve);
  const reject = useMutation(api.tickets.reject);
  const reopen = useMutation(api.tickets.reopen);
  const note = useMutation(api.tickets.note);
  const merge = useMutation(api.tickets.merge);
  const remove = useMutation(api.tickets.remove);
  const escalate = useMutation(api.tickets.escalate);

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
          <div className="muted small mono">
            {t.no} · {t.familyName}
          </div>
          <h1>{t.subject}</h1>
          <p className="muted">
            {TEAM_LABEL[t.fromTeam]} → {TEAM_LABEL[t.toTeam]} · {t.category}
            {t.caseType ? ` · ${t.caseType.toUpperCase()} case` : ""} · raised by {t.raiserName} on {fmtDate(t.createdAt)}
          </p>
        </div>
        <div className="pills">
          <PriorityPill p={t.priority} always />
          <StatusPills t={t} />
        </div>
      </div>

      {t.deleted && (
        <div className="alert">
          Deleted on {fmtTime(t.deleted.at ?? 0)}: {t.deleted.reason}. Only super admins see it; it stays on the sheet as Deleted.
        </div>
      )}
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
                      {p.away ? " (away)" : ""}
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
            <h3>Priority</h3>
            <PriorityEditor id={id} value={t.priority} canEdit={me.canSetPriority} />
            {t.status !== "closed" && (
              <dl className="details">
                <div>
                  <dt>Acknowledge by</dt>
                  <dd className={!t.acknowledgedAt && t.ackDue && Date.now() > t.ackDue ? "late" : ""}>
                    {t.ackDue ? fmtTime(t.ackDue) : "—"}
                    {t.acknowledgedAt && <span className="muted"> · done {fmtTime(t.acknowledgedAt)}</span>}
                  </dd>
                </div>
                <div>
                  <dt>First action by</dt>
                  <dd className={!t.firstActionAt && t.firstActionDue && Date.now() > t.firstActionDue ? "late" : ""}>
                    {t.firstActionDue ? fmtTime(t.firstActionDue) : "—"}
                    {t.firstActionAt && <span className="muted"> · done {fmtTime(t.firstActionAt)}</span>}
                  </dd>
                </div>
              </dl>
            )}
            <h3>Deadline</h3>
            <DeadlineEditor id={id} value={t.deadline} late={t.overdue} canEdit={me.canSetDeadline} />
            <h3>Escalation</h3>
            <p className={t.level > 1 ? "late" : ""}>
              {t.level === 1 ? "L1: with the team" : t.level === 2 ? `L2: with the ${TEAM_LABEL[t.toTeam]} admin` : "L3: with Leadership"}
              {t.escalationReason && <span className="muted"> · {t.escalationReason}</span>}
            </p>
            {t.levelDue && t.level < 3 && (
              <p className="muted small">
                If still open: {t.level < 2 && <>L2 on {fmtDeadline(t.levelDue.l2)}, </>}L3 on {fmtDeadline(t.levelDue.l3)}
              </p>
            )}
            <ExternalEditor id={id} value={t.externalWait} canEdit={me.canMarkExternal} />
            <h3>Case</h3>
            {t.location && (
              <p className="small">
                <span className="muted">Location:</span> {t.location}
              </p>
            )}
            {CASE_FIELDS.some((f) => t.case[f.key]) ? (
              <dl className="details">
                {CASE_FIELDS.filter((f) => t.case[f.key]).map((f) => (
                  <div key={f.key}>
                    <dt>{f.label}</dt>
                    <dd className={f.key === "amount" ? "" : "mono"}>{f.key === "amount" ? `₹${Number(t.case.amount).toLocaleString("en-IN")}` : t.case[f.key]}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted small">No case identifiers given.</p>
            )}
            {t.details.length > 0 && (
              <>
                <h3>Other details</h3>
                <dl className="details">
                  {t.details.map((d, i) => (
                    <div key={i}>
                      <dt>{d.label}</dt>
                      <dd>{d.value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            {t.resolution && (
              <>
                <h3>Resolution</h3>
                <dl className="details">
                  {t.resolution.evidence.map((e) => (
                    <div key={e.label}>
                      <dt>{e.label}</dt>
                      <dd>{e.value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="muted small">
                  {t.resolution.note && `${t.resolution.note} · `}Marked resolved{t.resolvedByName ? ` by ${t.resolvedByName}` : ""}
                  {t.resolvedAt ? ` on ${fmtTime(t.resolvedAt)}` : ""}
                </p>
              </>
            )}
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
                    <span className="mono small">{l.no}</span>{" "}
                    {l.relation === "merged_into"
                      ? "Merged into"
                      : l.relation === "merged"
                        ? "Merged into this one"
                        : l.relation === "parent"
                      ? `Passed on from ${TEAM_LABEL[l.fromTeam]}`
                      : l.relation === "child"
                        ? `Passed on to ${TEAM_LABEL[l.toTeam]}`
                        : l.relation === "duplicate_of"
                          ? "Same case as"
                          : "Same case, raised later"}
                    : {l.subject}
                  </span>
                  <span className="pills">
                    <Pill tone={l.status === "closed" ? "plain" : l.status === "resolved" ? "ok" : "wait"}>
                      {l.status === "closed" ? "Closed" : l.status === "resolved" ? "Resolved" : "Open"}
                    </Pill>
                  </span>
                </button>
              ))}
            </div>
          )}
          <TicketControls id={id} />
        </div>

        <div className="card stack">
          <div className="thread">
            <Message who={t.raiserName} image={t.raiserImage} side="raiser" at={t.createdAt} body={t.description || "(no description)"} files={t.files} lead />
            {messages.map((m) =>
              m.kind === "message" ? (
                <Message key={m._id} who={m.authorName} image={m.authorImage} side={m.side} at={m._creationTime} body={m.body} files={m.files} />
              ) : m.kind === "note" ? (
                <div key={m._id} className="msg note">
                  <div className="muted small">
                    <span className="person">
                      <Avatar name={m.authorName} url={m.authorImage} />
                      <strong>{m.authorName}</strong>
                    </span>{" "}
                    · staff note · {fmtTime(m._creationTime)}
                  </div>
                  <div className="msg-body">{m.body}</div>
                </div>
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
              {me.side === "handler" && <SavedReplies team={t.toTeam} onPick={(body) => setText(text.trim() ? `${text.trimEnd()}\n\n${body}` : body)} />}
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
                    {me.passOnTo.length === 1 ? `Pass on to ${me.passOnTo[0]}` : "Pass on to another team"}
                  </button>
                )}
                {me.canResolve && (
                  <button className="btn" onClick={() => setForm("resolve")}>
                    Mark resolved
                  </button>
                )}
                {me.canConfirm && (
                  <>
                    <button className="btn primary" onClick={() => setClosing(true)}>
                      Confirm and close
                    </button>
                    <button className="btn" onClick={() => setForm("reject")}>
                      Not resolved
                    </button>
                  </>
                )}
                {me.canClose && (
                  <button className="btn ghost" onClick={() => setClosing(true)}>
                    Close without a resolution
                  </button>
                )}
                {me.escalateTo && (
                  <button className="btn danger" onClick={() => setForm("escalate")}>
                    Escalate to L{me.escalateTo}
                  </button>
                )}
              </div>
            </div>
          )}
          {me.canReopen && (
            <div className="actions start">
              <button className="btn" onClick={() => setForm("reopen")}>
                Reopen
              </button>
            </div>
          )}
          {(me.canNote || me.canMerge || me.canDelete) && (
            <div className="actions start">
              {me.canNote && (
                <button className="btn ghost" onClick={() => setForm("note")}>
                  Add a staff note
                </button>
              )}
              {me.canMerge && (
                <button className="btn ghost" onClick={() => setForm("merge")}>
                  Merge into another ticket
                </button>
              )}
              {me.canDelete && (
                <button className="btn ghost danger-text" onClick={() => setForm("delete")}>
                  Delete
                </button>
              )}
            </div>
          )}
          {form === "note" && <NoteForm onSubmit={(body) => note({ id, body })} onDone={() => setForm("")} />}
          {form === "merge" && <MergeForm no={t.no} onSubmit={(into, reason) => merge({ id, into, reason })} onDone={() => setForm("")} />}
          {form === "delete" && (
            <ReasonForm
              title={`Delete ${t.no}`}
              note="For a test or a mistaken ticket. It disappears from every list and report; the raiser and assignee are told. Super admins can still open it, and the sheet marks it Deleted."
              label="Why is it being deleted?"
              button="Delete ticket"
              onSubmit={(reason) => remove({ id, reason })}
              onDone={() => setForm("")}
            />
          )}
          {closing && <CloseForm id={id} confirming={t.status === "resolved"} onDone={() => setClosing(false)} />}
          {form === "resolve" && <ResolveForm id={id} labels={me.evidence} family={t.familyName} onSubmit={resolve} onDone={() => setForm("")} />}
          {form === "reject" && (
            <ReasonForm title="Not resolved" label="What is still wrong?" button="Send it back" onSubmit={(reason) => reject({ id, reason })} onDone={() => setForm("")} />
          )}
          {form === "reopen" && (
            <ReasonForm title="Reopen this ticket" label="Why does it need reopening?" button="Reopen" onSubmit={(reason) => reopen({ id, reason })} onDone={() => setForm("")} />
          )}
          {form === "escalate" && (
            <ReasonForm
              title={`Escalate to L${me.escalateTo}`}
              note={me.escalateTo === 2 ? `${TEAM_LABEL[t.toTeam]}'s admin is told, with your reason.` : "The vertical's Leadership admin and the super admins are told, with your reason."}
              label="Why are you escalating?"
              button="Escalate"
              onSubmit={(reason) => escalate({ id, reason })}
              onDone={() => setForm("")}
            />
          )}
          {(t.status === "open" || t.status === "resolved") && !me.canReply && (
            <p className="muted small">You can read this ticket and add staff notes; only the two teams on it can reply.</p>
          )}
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

function PriorityPill({ p, always }: { p: Priority; always?: boolean }) {
  if (p === "P2" && !always) return null;
  return <Pill tone={p === "P0" ? "p0" : p === "P1" ? "bad" : "plain"}>{p}</Pill>;
}

type Summary = {
  status: Status;
  waitingOn: "handler" | "raiser";
  toTeam: TicketTeam;
  fromTeam: TicketTeam;
  overdue: boolean;
  ackLate: boolean;
  level: number;
  externalWait: string | null;
  openChildren: number;
  duplicate: boolean;
  reopenCount: number;
  rating: { tat: number; quality: number } | null;
  mergedInto?: string | null;
};
function StatusPills({ t }: { t: Summary }) {
  return (
    <>
      {t.status === "deleted" ? (
        <Pill tone="bad">Deleted</Pill>
      ) : t.status === "closed" && t.mergedInto ? (
        <Pill tone="plain">Merged</Pill>
      ) : t.status === "closed" ? (
        <>
          <Pill tone="plain">Closed</Pill>
          {t.rating && (
            <span className="small muted">
              TAT {t.rating.tat}/5 · Q {t.rating.quality}/5
            </span>
          )}
        </>
      ) : t.status === "resolved" ? (
        <Pill tone="ok">Resolved: {TEAM_LABEL[t.fromTeam]} to confirm</Pill>
      ) : (
        <Pill tone={t.waitingOn === "handler" ? "wait" : "ok"}>Waiting on {t.waitingOn === "handler" ? TEAM_LABEL[t.toTeam] : TEAM_LABEL[t.fromTeam]}</Pill>
      )}
      {t.ackLate && <Pill tone="bad">Not acknowledged</Pill>}
      {t.overdue && <Pill tone="bad">Overdue</Pill>}
      {t.level > 1 && t.status !== "closed" && <Pill tone="p0">L{t.level}</Pill>}
      {t.externalWait && t.status === "open" && <Pill tone="wait">L4: {t.externalWait}</Pill>}
      {t.openChildren > 0 && <Pill tone="plain">Passed on</Pill>}
      {t.duplicate && <Pill tone="plain">Same case</Pill>}
      {t.reopenCount > 0 && <Pill tone="plain">Reopened</Pill>}
    </>
  );
}

function PriorityEditor({ id, value, canEdit }: { id: Id<"tickets">; value: Priority; canEdit: boolean }) {
  const options = useQuery(api.tickets.options, canEdit ? {} : "skip");
  const setPriority = useMutation(api.tickets.setPriority);
  const [next, setNext] = useState<Priority | "">("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  if (!canEdit) return <p>{value}</p>;
  return (
    <div className="stack-sm">
      <div className="assign">
        <select aria-label="Priority" value={next || value} onChange={(e) => setNext(e.target.value === value ? "" : (e.target.value as Priority))}>
          {(options?.priorities ?? []).map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      {next && (
        <>
          <input aria-label="Reason" placeholder="Why does the priority change?" value={reason} onChange={(e) => setReason(e.target.value)} />
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button
              className="btn primary"
              disabled={!reason.trim()}
              onClick={async () => {
                try {
                  await setPriority({ id, priority: next, reason });
                  setNext("");
                  setReason("");
                } catch (e) {
                  setErr(errText(e));
                }
              }}
            >
              Change to {next}
            </button>
            <button className="btn ghost" onClick={() => (setNext(""), setErr(""))}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function DeadlineEditor({ id, value, late, canEdit }: { id: Id<"tickets">; value: number; late: boolean; canEdit: boolean }) {
  const setDeadline = useMutation(api.tickets.setDeadline);
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState(isoDay(value));
  const [time, setTime] = useState(new Date(value + 5.5 * 3600_000).toISOString().slice(11, 16));
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="stack-sm">
      <p className={late ? "late" : ""}>
        {fmtDeadline(value)}{" "}
        {canEdit && !editing && (
          <button className="btn ghost small" onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </p>
      {editing && (
        <>
          <div className="actions start">
            <input type="date" aria-label="New due date" value={day} min={isoDay(Date.now())} onChange={(e) => setDay(e.target.value)} />
            <input type="time" aria-label="New due time" value={time} step={900} onChange={(e) => setTime(e.target.value)} />
          </div>
          <input aria-label="Reason" placeholder="Why does the deadline change? (shown in the thread)" value={reason} onChange={(e) => setReason(e.target.value)} />
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button
              className="btn primary"
              disabled={!reason.trim()}
              onClick={async () => {
                try {
                  await setDeadline({ id, deadline: atIst(day, time || "23:59"), reason });
                  setEditing(false);
                  setReason("");
                } catch (e) {
                  setErr(errText(e));
                }
              }}
            >
              Save deadline
            </button>
            <button className="btn ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** L4: a bank or vendor must act. */
function ExternalEditor({ id, value, canEdit }: { id: Id<"tickets">; value: string | null; canEdit: boolean }) {
  const mark = useMutation(api.tickets.external);
  const [editing, setEditing] = useState(false);
  const [party, setParty] = useState("");
  const [err, setErr] = useState("");
  const save = async (p: string) => {
    try {
      await mark({ id, party: p });
      setEditing(false);
      setParty("");
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <div className="stack-sm">
      {value ? (
        <p>
          L4: waiting on <strong>{value}</strong>{" "}
          {canEdit && (
            <button className="btn ghost small" onClick={() => void save("")}>
              Clear
            </button>
          )}
        </p>
      ) : (
        canEdit &&
        !editing && (
          <div>
            <button className="btn ghost small" onClick={() => setEditing(true)}>
              Waiting on a bank or vendor (L4)
            </button>
          </div>
        )
      )}
      {editing && (
        <div className="actions start">
          <input aria-label="Bank or vendor" placeholder="e.g. Bank of Maharashtra CPC" value={party} onChange={(e) => setParty(e.target.value)} />
          <button className="btn primary" disabled={!party.trim()} onClick={() => void save(party)}>
            Mark L4
          </button>
          <button className="btn ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
      {err && <div className="alert">{err}</div>}
    </div>
  );
}

function ResolveForm({
  id,
  labels,
  family,
  onSubmit,
  onDone,
}: {
  id: Id<"tickets">;
  labels: string[];
  family: string;
  onSubmit: (a: { id: Id<"tickets">; evidence: { label: string; value: string }[]; note?: string }) => Promise<unknown>;
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const ready = labels.every((l) => values[l]?.trim());
  return (
    <div className="card stack-sm rate">
      <h3>Mark resolved</h3>
      <p className="muted small">
        {family}: give the evidence below. The raiser then confirms and closes it, or sends it back.
      </p>
      {labels.map((l) => (
        <label key={l}>
          {l}
          <input value={values[l] ?? ""} onChange={(e) => setValues({ ...values, [l]: e.target.value })} />
        </label>
      ))}
      <label>
        Note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!ready}
          onClick={async () => {
            try {
              await onSubmit({ id, evidence: labels.map((label) => ({ label, value: values[label] ?? "" })), note: note || undefined });
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Mark resolved
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** A staff-only note: both teams on the ticket are told; DSAs and VHs never see it. */
function NoteForm({ onSubmit, onDone }: { onSubmit: (body: string) => Promise<unknown>; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>Staff note</h3>
      <p className="muted small">Seen by NoBroker staff only, never by DSAs or VHs. Both teams on the ticket are told.</p>
      <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Note" />
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!body.trim()}
          onClick={async () => {
            setErr("");
            try {
              await onSubmit(body);
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Add note
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Super admins: close this ticket as a duplicate of another open one. */
function MergeForm({ no, onSubmit, onDone }: { no: string; onSubmit: (into: string, reason: string) => Promise<unknown>; onDone: () => void }) {
  const [into, setInto] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>Merge {no} into another ticket</h3>
      <p className="muted small">
        {no} closes as merged and points to the ticket that stays, which gets a note. Reports count the case once. DSA queries merge only into another query from the
        same DSA.
      </p>
      <label>
        Ticket to keep
        <input value={into} placeholder={no.startsWith("DSAT") ? "DSAT000012" : "NBLT000012"} onChange={(e) => setInto(e.target.value)} />
      </label>
      <label>
        Why are they the same?
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!into.trim() || !reason.trim()}
          onClick={async () => {
            setErr("");
            try {
              await onSubmit(into, reason);
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Merge
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ReasonForm({
  title,
  note,
  label,
  button,
  onSubmit,
  onDone,
}: {
  title: string;
  note?: string;
  label: string;
  button: string;
  onSubmit: (reason: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>{title}</h3>
      {note && <p className="muted small">{note}</p>}
      <label>
        {label}
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!reason.trim()}
          onClick={async () => {
            try {
              await onSubmit(reason);
              onDone();
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {button}
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function CloseForm({ id, confirming, onDone }: { id: Id<"tickets">; confirming?: boolean; onDone: () => void }) {
  const close = useMutation(api.tickets.close);
  const [tat, setTat] = useState<number | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  return (
    <div className="card stack-sm rate">
      <h3>{confirming ? "Confirm it's resolved, and rate how it was handled" : "Close and rate how it was handled"}</h3>
      <p className="muted small">0 is worst, 5 is best. Only you can close this ticket; a rating of 2 or less alerts the team's Leadership admin.</p>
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
  const [family, setFamily] = useState("");
  const [otherText, setOtherText] = useState("");
  const [caseType, setCaseType] = useState<"" | "mis" | "spot">("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [kase, setKase] = useState<Partial<Record<CaseField, string>>>({});
  const [checked, setChecked] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ label: string; value: string }[]>([]);
  const [priority, setPriority] = useState<Priority>("P2");
  const [deadline, setDeadline] = useState(isoDay(Date.now() + 2 * 86_400_000));
  const [deadlineTime, setDeadlineTime] = useState("18:00");
  const [raiseAnyway, setRaiseAnyway] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Passing on: start from the ticket's subject, case and details.
  useEffect(() => {
    if (!parent) return;
    setSubject(parent.ticket.subject);
    setKase(parent.ticket.case);
    setChecked(Object.fromEntries(parent.ticket.details.filter((d) => DETAIL_CHECKLIST.includes(d.label)).map((d) => [d.label, d.value])));
    setExtra(parent.ticket.details.filter((d) => !DETAIL_CHECKLIST.includes(d.label)));
    setDescription(parent.ticket.description);
    setPriority(parent.ticket.priority);
    setFrom(parent.ticket.toTeam);
  }, [parent?.ticket._id]);

  const fromOpts = options?.teams ?? [];
  const fromTeam = from || (fromOpts.length === 1 ? fromOpts[0].from : "");
  // Passing on offers only the teams this ticket may go to next.
  const passTo = parent?.me.passOnTo;
  const toOpts = (fromOpts.find((o) => o.from === fromTeam)?.to ?? []).filter((o) => !passTo || passTo.includes(o.label));
  const toTeam = to || (toOpts.length === 1 ? toOpts[0].to : "");
  const cats = useMemo(() => toOpts.find((o) => o.to === toTeam)?.categories ?? [], [toOpts, toTeam]);
  const cat = cats.find((c) => c.key === category);
  const needs = cat?.needs ?? [];
  const families = options?.families ?? [];
  const groups = families.map((f) => ({ f, cats: cats.filter((c) => c.family === f.code) })).filter((g) => g.cats.length);
  // Dates from the backend's working-time settings; the rules behind them are never shown.
  const targets = useQuery(api.tickets.targets, toTeam ? { toTeam: toTeam as TicketTeam, category: category || undefined, priority } : "skip");
  const earliest = targets?.earliest ?? Date.now();

  useEffect(() => {
    if (cat?.caseType) setCaseType(cat.caseType);
  }, [cat?.key]);
  // Move the deadline up to the earliest allowed when the query type needs more time.
  useEffect(() => {
    if (targets && atIst(deadline, deadlineTime || "23:59") < targets.earliest) {
      setDeadline(isoDay(targets.earliest));
      setDeadlineTime(new Date(targets.earliest + 5.5 * 3600_000).toISOString().slice(11, 16));
    }
  }, [targets?.earliest]);

  // Open tickets about the same case or invoice, checked a moment after typing stops.
  const caseKey = JSON.stringify({ lan: kase.lan, bank: kase.bank, dsaCode: kase.dsaCode, invoiceNo: kase.invoiceNo });
  const [checkKey, setCheckKey] = useState(caseKey);
  useEffect(() => {
    const t = setTimeout(() => setCheckKey(caseKey), 400);
    return () => clearTimeout(t);
  }, [caseKey]);
  const k = JSON.parse(checkKey) as Partial<Record<CaseField, string>>;
  const checkable = !!((k.lan?.trim() && k.bank?.trim() && k.dsaCode?.trim()) || k.invoiceNo?.trim());
  const similarAll = useQuery(api.tickets.similar, checkable ? k : "skip");
  const similar = (similarAll ?? []).filter((x) => x._id !== parentId);
  useEffect(() => setRaiseAnyway(false), [checkKey]);

  async function submit() {
    setErr("");
    if (!fromTeam || !toTeam) return setErr("Choose who the ticket is to.");
    if (!category) return setErr("Choose a query type.");
    if (similar.length && !raiseAnyway) return setErr("An open ticket matches this case. Open it and add to it, or tick “Raise anyway”.");
    setBusy(true);
    try {
      const details = [...DETAIL_CHECKLIST.filter((l) => l in checked).map((l) => ({ label: l, value: checked[l] })), ...extra];
      const id = await create({
        fromTeam: fromTeam as TicketTeam,
        toTeam: toTeam as TicketTeam,
        category,
        family: category === "other" ? family : undefined,
        otherText: category === "other" ? otherText : undefined,
        caseType: caseType || undefined,
        subject,
        description,
        details,
        case: kase,
        priority,
        deadline: atIst(deadline, deadlineTime || "23:59"),
        parentId,
        duplicateOf: similar.length && raiseAnyway ? similar[0]._id : undefined,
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
              {groups.map((g) => (
                <optgroup key={g.f.code} label={`${g.f.code} ${g.f.label}`}>
                  {g.cats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </optgroup>
              ))}
              {cats.some((c) => c.key === "other") && <option value="other">Other (describe the issue)</option>}
            </select>
          </label>
          <label>
            Priority
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {(options?.priorities ?? []).map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {targets && (
          <p className="muted small">
            Acknowledge by {fmtDeadline(targets.ackDue)} · first action by {fmtDeadline(targets.firstActionDue)}
          </p>
        )}
        {category === "other" && (
          <div className="grid2">
            <label>
              Which area?
              <select value={family} onChange={(e) => setFamily(e.target.value)}>
                <option value="">Choose…</option>
                {families.map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.code} {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Describe the issue
              <input value={otherText} onChange={(e) => setOtherText(e.target.value)} placeholder="What is this query about?" />
            </label>
          </div>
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
        <h3>Case</h3>
        <p className="muted small">
          {needs.length
            ? `This query type needs: ${CASE_FIELDS.filter((f) => needs.includes(f.key)).map((f) => f.label).join(", ")}.`
            : "Give what you have: it links tickets about the same case."}
        </p>
        <div className="grid2">
          {CASE_FIELDS.map((f) => (
            <label key={f.key}>
              {f.label}
              {needs.includes(f.key) ? " *" : ""}
              <input
                type={f.key === "caseDate" ? "date" : "text"}
                inputMode={f.key === "amount" ? "decimal" : undefined}
                value={kase[f.key] ?? ""}
                max={f.key === "caseDate" ? isoDay(Date.now()) : undefined}
                onChange={(e) => setKase({ ...kase, [f.key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Case type
            <select value={caseType} onChange={(e) => setCaseType(e.target.value as "" | "mis" | "spot")}>
              <option value="">Not needed</option>
              <option value="mis">MIS</option>
              <option value="spot">Spot</option>
            </select>
          </label>
        </div>
        {similar.length > 0 && (
          <div className="alert stack-sm">
            <strong>
              {similar.length === 1 ? "An open ticket is" : `${similar.length} open tickets are`} about the same case. Add to it rather than raising another.
            </strong>
            {similar.map((x) => (
              <div key={x._id} className="actions start">
                <span>
                  <span className="mono">{x.no}</span> {TEAM_LABEL[x.fromTeam]} → {TEAM_LABEL[x.toTeam]}: {x.subject}
                </span>
                {x.canOpen ? (
                  <button className="btn small" onClick={() => onDone(x._id)}>
                    Open it
                  </button>
                ) : (
                  <span className="muted small">(not on your team's list)</span>
                )}
              </div>
            ))}
            <label className="check">
              <input type="checkbox" checked={raiseAnyway} onChange={(e) => setRaiseAnyway(e.target.checked)} />
              Raise anyway, linked to {similar[0].no}, so the case is counted once
            </label>
          </div>
        )}
        <h3>Other details</h3>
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
          <span>Resolve by (date and time, India time)</span>
          <div className="actions start">
            <input type="date" aria-label="Due date" value={deadline} min={isoDay(earliest)} onChange={(e) => setDeadline(e.target.value)} />
            <input type="time" aria-label="Due time" value={deadlineTime} step={900} onChange={(e) => setDeadlineTime(e.target.value)} />
          </div>
        </div>
        {targets && targets.earliest > Date.now() + 60_000 && <p className="muted small">Earliest you can set: {fmtDeadline(targets.earliest)}.</p>}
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

/** The answering team's saved replies (edited by its admins on the Routing tab): picking one adds it to the reply. */
function SavedReplies({ team, onPick }: { team: TicketTeam; onPick: (body: string) => void }) {
  const t = useQuery(api.templates.list, { team });
  if (!t?.rows.length) return null;
  return (
    <select
      aria-label="Use a saved reply"
      value=""
      onChange={(e) => {
        const row = t.rows.find((r) => r._id === e.target.value);
        if (row) onPick(row.body);
      }}
      style={{ maxWidth: 360 }}
    >
      <option value="">Use a saved reply…</option>
      {t.rows.map((r) => (
        <option key={r._id} value={r._id}>
          {r.title}
        </option>
      ))}
    </select>
  );
}
