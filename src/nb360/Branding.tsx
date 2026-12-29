/**
 * Branding requests in NB 360 (#branding), and the Payouts team's finance emails (#finance).
 * Branding works the requests in CreateVE; this shows the requester where theirs is and lets them accept it or ask
 * for changes. Branding (and the Brand lead) see every request here, mirrored from CreateVE.
 */
import { useEffect, useState } from "react";
import { api, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, Pill, errText, fmtTime } from "../shared/ui";
import { BrandingForm, BrandingRows, BrandingStatus, type BrandingPrefill } from "../shared/branding";

/** "Request a creative" in Bank rules leaves the lender here for the new-request form to start with. */
export const PREFILL_KEY = "nb360.brandingPrefill";
export function requestCreative(p: BrandingPrefill) {
  sessionStorage.setItem(PREFILL_KEY, JSON.stringify(p));
  go("#branding:new");
}
function takePrefill(): BrandingPrefill | undefined {
  const raw = sessionStorage.getItem(PREFILL_KEY);
  sessionStorage.removeItem(PREFILL_KEY);
  try {
    return raw ? (JSON.parse(raw) as BrandingPrefill) : undefined;
  } catch {
    return undefined;
  }
}

const go = (hash: string) => {
  location.hash = hash;
};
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

// ---------- Branding ----------

export function BrandingScreen() {
  const part = useHashPart("branding");
  if (part === "new") return <NewRequest />;
  if (part === "flags") return <CatalogFlags />;
  if (part) return <RequestPage id={part} />;
  return <RequestList />;
}

type View = "mine" | "open" | "review" | "closed" | "all";

function RequestList() {
  const opts = useQuery(api.branding.options);
  const [view, setView] = useState<View | null>(null);
  const [source, setSource] = useState<"" | "staff" | "vh" | "dsa">("");
  const [search, setSearch] = useState("");
  const shownView: View = view ?? (opts?.seesAll ? "open" : "mine");
  const list = useQuery(api.branding.list, opts ? { view: shownView, source, search } : "skip");
  if (!opts) return <p className="muted">Loading…</p>;
  const views: [View, string][] = opts.seesAll
    ? [["open", "Open"], ["review", "Waiting on the requester or Brand lead"], ["closed", "Closed"], ["all", "All"], ["mine", "Raised by me"]]
    : [["mine", "All mine"], ["open", "Open"], ["closed", "Closed"]];
  const s = list?.stats;
  return (
    <section className="stack">
      <div className="card-head">
        <div>
          <h1>Branding requests</h1>
          <p className="muted">
            {opts.seesAll
              ? "Every request raised in NB 360, VH360 and on DSA help links, as CreateVE has it. Work them in CreateVE."
              : "Ask Branding for a poster, deck, video or other creative. Branding works on it in CreateVE; you follow it here."}
          </p>
        </div>
        <div className="actions">
          {opts.seesAll && (
            <button className="btn" onClick={() => go("#branding:flags")}>
              Catalog changes{s?.flags ? ` (${s.flags})` : ""}
            </button>
          )}
          <button className="btn primary" onClick={() => go("#branding:new")}>
            New request
          </button>
        </div>
      </div>
      {opts.seesAll && !!s?.flags && (
        <div className="note">
          The NB Catalog changed a lender that {s.flags === 1 ? "a delivered creative is" : `${s.flags} delivered creatives are`} about.{" "}
          <button className="linkish" onClick={() => go("#branding:flags")}>
            Check {s.flags === 1 ? "it" : "them"}
          </button>
          : refresh, withdraw, or mark it still right.
        </div>
      )}
      {!opts.connected && <div className="note">The link to CreateVE isn't switched on yet. Requests are kept and go to Branding as soon as it is.</div>}
      {s && (
        <div className="br-stats">
          <div>
            <strong>{s.open ?? 0}</strong>
            <span className="muted small">open</span>
          </div>
          <div>
            <strong>{s.review ?? 0}</strong>
            <span className="muted small">delivered, not yet accepted</span>
          </div>
          {opts.seesAll && (
            <div>
              <strong>{s.brandLead ?? 0}</strong>
              <span className="muted small">with the Brand lead</span>
            </div>
          )}
          <div>
            <strong>{s.accepted ?? 0}</strong>
            <span className="muted small">accepted</span>
          </div>
          <div>
            <strong>{s.speed != null ? s.speed.toFixed(1) : "–"}</strong>
            <span className="muted small">speed rating</span>
          </div>
          <div>
            <strong>{s.quality != null ? s.quality.toFixed(1) : "–"}</strong>
            <span className="muted small">quality rating</span>
          </div>
        </div>
      )}
      <div className="filters">
        <div className="pills" role="tablist">
          {views.map(([v, label]) => (
            <button key={v} role="tab" aria-selected={shownView === v} className={shownView === v ? "tab on" : "tab"} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
        </div>
        {opts.seesAll && (
          <select aria-label="Raised from" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
            <option value="">Raised anywhere</option>
            <option value="staff">NB 360 (staff)</option>
            <option value="vh">VH360 (VHs)</option>
            <option value="dsa">DSA help links</option>
          </select>
        )}
        <input className="search" placeholder="Search title, name or NBBR number" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search requests" />
      </div>
      {!list ? <p className="muted">Loading…</p> : <BrandingRows rows={list.rows} onOpen={(id) => go(`#branding:${id}`)} showRaiser={opts.seesAll} />}
    </section>
  );
}

function NewRequest() {
  const opts = useQuery(api.branding.options);
  const create = useMutation(api.branding.create);
  const [prefill] = useState(takePrefill);
  if (!opts) return <p className="muted">Loading…</p>;
  return (
    <section className="stack form-narrow">
      <button className="btn ghost back" onClick={() => go("#branding")}>
        ← Branding requests
      </button>
      <h1>New Branding request</h1>
      <BrandingForm options={opts} prefill={prefill} onSubmit={async (f) => go(`#branding:${(await create(f)).id}`)} />
    </section>
  );
}

/** Delivered creatives whose lender changed in the NB Catalog since: the Brand lead refreshes, withdraws or keeps each. */
function CatalogFlags() {
  const [view, setView] = useState<"open" | "handled">("open");
  const list = useQuery(api.branding.flags, { view });
  const handle = useMutation(api.branding.handleFlag);
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#branding")}>
        ← Branding requests
      </button>
      <div>
        <h1>Catalog changes</h1>
        <p className="muted">
          When the NB Catalog changes a lender's payout or conditions, every delivered creative about that lender shows here. Refresh it (raise a new request for it),
          tell people to stop using it, or mark it still right.
        </p>
      </div>
      <div className="pills" role="tablist">
        {(["open", "handled"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "tab on" : "tab"} onClick={() => setView(v)}>
            {v === "open" ? "To check" : "Handled"}
          </button>
        ))}
      </div>
      {!list ? (
        <p className="muted">Loading…</p>
      ) : !list.rows.length ? (
        <Empty>{view === "open" ? "Nothing to check: no lender has changed since its creatives were delivered." : "Nothing handled yet."}</Empty>
      ) : (
        list.rows.map((f) => <FlagCard key={f.id} f={f} canHandle={list.brandLead && view === "open"} onHandle={(note) => handle({ id: f.id, note })} />)
      )}
    </section>
  );
}

type Flag = ResultOf<"branding.flags">["rows"][number];
function FlagCard({ f, canHandle, onHandle }: { f: Flag; canHandle: boolean; onHandle: (note: string) => Promise<unknown> }) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const done = (n: string) => {
    setBusy(true);
    setErr("");
    onHandle(n)
      .catch((e) => setErr(errText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="card stack-sm">
      <div className="card-head">
        <div>
          <div className="mono small muted">{f.no}</div>
          <button className="linkish" onClick={() => go(`#branding:${f.requestId}`)}>
            <b>{f.title}</b>
          </button>
          <div className="muted small">
            {f.typeLabel} · for {f.audienceLabel} · delivered {f.deliveredAt ? fmtTime(f.deliveredAt) : "—"}
          </div>
        </div>
        <Pill tone={f.handledAt ? "plain" : "bad"}>{f.bank}</Pill>
      </div>
      <div className="small muted">What changed in the catalog, {fmtTime(f.at)}:</div>
      <div className="flag-change">{f.change}</div>
      {f.handledAt ? (
        <div className="note small">
          Handled by {f.handledBy} {fmtTime(f.handledAt)}: {f.handledNote}
        </div>
      ) : canHandle ? (
        <>
          <label>
            What you did <span className="muted small">(kept with the request)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Raised NBBR000123 to refresh it" />
          </label>
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button className="btn" disabled={busy} onClick={() => done(note.trim() || "Still right: no change needed.")}>
              {note.trim() ? "Mark handled" : "Still right"}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => done(note.trim() || "Withdrawn: people told to stop using it.")}>
              Withdrawn
            </button>
          </div>
        </>
      ) : (
        <p className="muted small">The Brand lead handles these.</p>
      )}
    </div>
  );
}

function RequestPage({ id }: { id: string }) {
  const got = useQuery(api.branding.get, { id });
  const accept = useMutation(api.branding.accept);
  const changes = useMutation(api.branding.changes);
  const revise = useMutation(api.branding.revise);
  const decide = useMutation(api.branding.decideExtra);
  const retry = useMutation(api.branding.retry);
  if (!got) return <p className="muted">Loading…</p>;
  const r = got.request;
  return (
    <section className="stack form-narrow">
      <button className="btn ghost back" onClick={() => go("#branding")}>
        ← Branding requests
      </button>
      {got.seesAll && r.createveCode && <p className="muted small">In CreateVE as {r.createveCode}.</p>}
      {got.seesAll && r.dsa && "mobile" in r.dsa && (
        <p className="muted small">
          DSA contact: {r.dsa.mobile}, {r.dsa.email}
        </p>
      )}
      <BrandingStatus
        r={r}
        acts={
          got.mine
            ? {
                accept: (x) => accept({ id, ...x }),
                changes: (x) => changes({ id, ...x }),
                revise: (x) => revise({ id, ...x }),
              }
            : undefined
        }
        notMine={got.mine ? undefined : `Waiting on ${r.raisedKind === "dsa" ? "the DSA" : r.raiser}.`}
        lead={got.brandLead ? (allow, note) => decide({ id, allow, note }) : undefined}
        onRetry={() => retry({ id })}
      />
    </section>
  );
}

// ---------- Finance emails ----------

export function FinanceScreen() {
  const part = useHashPart("finance");
  if (part === "data") return <PayoutData />;
  if (part) return <EmailPage id={part} />;
  return <EmailList />;
}

type Overview = ResultOf<"finance.overview">;

function SendingNote({ o }: { o: Overview }) {
  if (o.sending.ready) return <p className="muted small">Emails go from {o.sending.from}. The DSA's VH is always copied.</p>;
  return <div className="note">Email sending isn't set up yet, so nothing can be sent. Drafts are made and kept; once sending is on, check them and press Send.</div>;
}

function EmailList() {
  const o = useQuery(api.finance.overview);
  const [status, setStatus] = useState("draft");
  const [kind, setKind] = useState("");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [draftMonth, setDraftMonth] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useQuery(api.finance.list, { status, kind, month, search });
  const send = useMutation(api.finance.send);
  const discard = useMutation(api.finance.discard);
  const draft = useMutation(api.finance.draftMonth);
  if (!o) return <p className="muted">Loading…</p>;
  const rows = list?.rows ?? [];
  const sendable = rows.filter((r) => (r.status === "draft" || r.status === "failed") && picked.has(r.id));
  const act = async (p: Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ tone: "ok", text: await p });
      setPicked(new Set());
    } catch (e) {
      setMsg({ tone: "bad", text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  const dm = draftMonth || o.months[0]?.code || o.thisMonth;
  return (
    <section className="stack">
      <div className="card-head">
        <div>
          <h1>Finance emails</h1>
          <p className="muted">
            Payout processed, payout on hold, monthly statements and invoice requests to DSAs, from the Payouts tab of the NB360 sheet. Check each draft, then send.
          </p>
        </div>
        <button className="btn" onClick={() => go("#finance:data")}>
          Payouts tab ({o.payoutRows})
        </button>
      </div>
      <SendingNote o={o} />
      <p className="muted small">{o.syncedAt ? `Sheet last read ${fmtTime(o.syncedAt)}.` : "The Payouts tab hasn't been read yet: the sheet's script needs installing."}</p>

      <div className="card stack-sm">
        <h3>Draft for a month</h3>
        <div className="filters">
          <select aria-label="Month" value={dm} onChange={(e) => setDraftMonth(e.target.value)}>
            {(o.months.length ? o.months : [{ code: o.thisMonth, label: "This month" }]).map((m) => (
              <option key={m.code} value={m.code}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void act((async () => { const r = await draft({ month: dm, kind: "statement" }); return `Statements: ${r.drafted} drafted for ${r.dsas} DSAs${r.alreadySent ? `, ${r.alreadySent} already sent` : ""}${r.noEmail ? `, ${r.noEmail} with no email on the sheet` : ""}.`; })())}
          >
            Draft statements
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void act((async () => { const r = await draft({ month: dm, kind: "invoice_request" }); return `Invoice requests: ${r.drafted} drafted for ${r.dsas} DSAs${r.alreadySent ? `, ${r.alreadySent} already sent` : ""}${r.noEmail ? `, ${r.noEmail} with no email on the sheet` : ""}.`; })())}
          >
            Draft invoice requests
          </button>
        </div>
        <p className="muted small">Payout processed and on hold emails are drafted by themselves when a row changes on the sheet.</p>
      </div>

      <div className="filters">
        <div className="pills" role="tablist">
          {o.statuses.map((s) => (
            <button key={s.code} role="tab" aria-selected={status === s.code} className={status === s.code ? "tab on" : "tab"} onClick={() => (setStatus(s.code), setPicked(new Set()))}>
              {s.label} {o.counts[s.code as keyof typeof o.counts] ? `(${o.counts[s.code as keyof typeof o.counts]})` : ""}
            </button>
          ))}
        </div>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {o.kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </select>
        <select aria-label="Month filter" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">All months</option>
          {o.months.map((m) => (
            <option key={m.code} value={m.code}>
              {m.label}
            </option>
          ))}
        </select>
        <input className="search" placeholder="Search DSA, code or subject" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search emails" />
      </div>

      {(status === "draft" || status === "failed") && rows.length > 0 && (
        <div className="actions start">
          <button className="btn small" onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.slice(0, 50).map((r) => r.id)))}>
            {picked.size === rows.length ? "Clear" : `Pick ${Math.min(rows.length, 50)}`}
          </button>
          <button
            className="btn primary small"
            disabled={busy || !sendable.length || !o.sending.ready}
            onClick={() =>
              void act(
                (async () => { const r = await send({ ids: sendable.map((x) => x.id) }); return r.failed.length ? `Sent ${r.sent}. ${r.failed.length} didn't send: open them to see why.` : `Sent ${r.sent}.`; })(),
              )
            }
          >
            Send {sendable.length || ""}
          </button>
          <button className="btn small" disabled={busy || !picked.size} onClick={() => void act((async () => `Discarded ${(await discard({ ids: [...picked] })).changed}.`)())}>
            Discard
          </button>
        </div>
      )}
      {msg && <div className={msg.tone === "ok" ? "alert ok" : "alert"}>{msg.text}</div>}

      {!list ? (
        <p className="muted">Loading…</p>
      ) : !rows.length ? (
        <Empty>Nothing here.</Empty>
      ) : (
        <table className="br-table">
          <thead>
            <tr>
              {(status === "draft" || status === "failed") && <th aria-label="Pick" />}
              <th>Email</th>
              <th>DSA</th>
              <th>To</th>
              <th>{status === "sent" ? "Sent" : "Updated"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="click" onClick={() => go(`#finance:${r.id}`)}>
                {(status === "draft" || status === "failed") && (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Pick ${r.subject}`}
                      checked={picked.has(r.id)}
                      onChange={(e) => {
                        const n = new Set(picked);
                        e.target.checked ? n.add(r.id) : n.delete(r.id);
                        setPicked(n);
                      }}
                    />
                  </td>
                )}
                <td>
                  <div className="muted small">
                    {r.kindLabel} · {r.monthLabel}
                    {r.edited ? " · edited" : ""}
                  </div>
                  <button type="button" className="linkish" onClick={(e) => (e.stopPropagation(), go(`#finance:${r.id}`))}>
                    {r.subject}
                  </button>
                  {r.error && <div className="small" style={{ color: "var(--red)" }}>{r.error}</div>}
                </td>
                <td>
                  {r.dsaName}
                  <div className="muted small mono">{r.dsaCode}</div>
                </td>
                <td className="small">
                  {r.to ?? <Pill tone="bad">No email</Pill>}
                  {r.cc && <div className="muted">cc {r.cc}</div>}
                </td>
                <td className="small muted">
                  {fmtTime(r.sentAt ?? r.updatedAt)}
                  {r.sentBy && <div>by {r.sentBy}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function EmailPage({ id }: { id: string }) {
  const got = useQuery(api.finance.get, { id });
  const save = useMutation(api.finance.save);
  const send = useMutation(api.finance.send);
  const discard = useMutation(api.finance.discard);
  const [edit, setEdit] = useState<{ to: string; cc: string; subject: string; body: string } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!got) return <p className="muted">Loading…</p>;
  const e = got.email;
  const open = e.status === "draft" || e.status === "failed";
  const run = (p: Promise<unknown>) => {
    setBusy(true);
    setErr("");
    p.catch((x) => setErr(errText(x))).finally(() => setBusy(false));
  };
  return (
    <section className="stack form-narrow">
      <button className="btn ghost back" onClick={() => go("#finance")}>
        ← Finance emails
      </button>
      <div className="card-head">
        <div>
          <div className="muted small">
            {e.kindLabel} · {e.monthLabel} · {e.dsaName} ({e.dsaCode})
          </div>
          <h1 style={{ margin: 0 }}>{e.subject}</h1>
        </div>
        <Pill tone={e.status === "sent" ? "ok" : e.status === "failed" ? "bad" : "plain"}>{e.statusLabel}</Pill>
      </div>
      {e.error && <div className="alert">{e.error}</div>}
      {e.sentAt && (
        <p className="muted small">
          Sent {fmtTime(e.sentAt)} by {e.sentBy}.
        </p>
      )}
      {edit ? (
        <div className="card stack-sm">
          <label>
            To (the DSA)
            <input type="email" value={edit.to} onChange={(x) => setEdit({ ...edit, to: x.target.value })} />
          </label>
          <label>
            Copy (their VH)
            <input type="email" value={edit.cc} onChange={(x) => setEdit({ ...edit, cc: x.target.value })} />
          </label>
          <label>
            Subject
            <input value={edit.subject} onChange={(x) => setEdit({ ...edit, subject: x.target.value })} />
          </label>
          <label>
            Email
            <textarea rows={16} value={edit.body} onChange={(x) => setEdit({ ...edit, body: x.target.value })} />
          </label>
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button className="btn primary" disabled={busy} onClick={() => run(save({ id, ...edit }).then(() => setEdit(null)))}>
              Save
            </button>
            <button className="btn ghost" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="card stack-sm">
            <div className="small">
              <strong>To:</strong> {e.to ?? <span style={{ color: "var(--red)" }}>no email address on the sheet</span>}
              {e.cc && (
                <>
                  {" "}
                  · <strong>Copy:</strong> {e.cc}
                </>
              )}
            </div>
            <iframe title="How the email looks" sandbox="" srcDoc={got.html} style={{ width: "100%", height: 420, border: "1px solid var(--line)", borderRadius: 8 }} />
            {e.edited && <p className="muted small">Edited by {e.editedBy}: the sheet no longer changes its words.</p>}
          </div>
          {err && <div className="alert">{err}</div>}
          {open && (
            <div className="actions start">
              <button className="btn primary" disabled={busy || !got.sendingReady || !e.to} title={!got.sendingReady ? "Email sending isn't set up yet." : undefined} onClick={() => run((async () => { const r = await send({ ids: [id] }); if (r.failed[0]) setErr(r.failed[0].error ?? "It didn't send."); })())}>
                Send
              </button>
              <button className="btn" onClick={() => setEdit({ to: e.to ?? "", cc: e.cc ?? "", subject: e.subject, body: e.body })}>
                Edit
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => run(discard({ ids: [id] }))}>
                Discard
              </button>
            </div>
          )}
          {e.status === "discarded" && (
            <div className="actions start">
              <button className="btn" disabled={busy} onClick={() => run(discard({ ids: [id], restore: true }))}>
                Bring it back as a draft
              </button>
            </div>
          )}
        </>
      )}
      <div className="card stack-sm">
        <h3>Cases in this email</h3>
        <table className="br-table">
          <thead>
            <tr>
              <th>LAN</th>
              <th>Bank</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {got.cases.map((c) => (
              <tr key={c.lan}>
                <td className="mono">{c.lan}</td>
                <td>{c.bank}</td>
                <td>₹{c.amount.toLocaleString("en-IN")}</td>
                <td className="small">
                  {c.status}
                  {c.utr && <div className="muted">UTR {c.utr}</div>}
                  {c.holdReason && <div className="muted">{c.holdReason}</div>}
                  {!c.onSheet && <div style={{ color: "var(--red)" }}>No longer on the sheet</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PayoutData() {
  const o = useQuery(api.finance.overview);
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const data = useQuery(api.finance.payouts, { month, search });
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#finance")}>
        ← Finance emails
      </button>
      <h1>Payouts tab, as NB 360 last read it</h1>
      <p className="muted">Change the data on the sheet; NB 360 reads it every 5 minutes. Showing up to 500 rows.</p>
      <div className="filters">
        <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">All months</option>
          {o?.months.map((m) => (
            <option key={m.code} value={m.code}>
              {m.label}
            </option>
          ))}
        </select>
        <input className="search" placeholder="Search DSA, code, LAN or bank" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search payouts" />
      </div>
      {!data ? (
        <p className="muted">Loading…</p>
      ) : !data.rows.length ? (
        <Empty>No rows.</Empty>
      ) : (
        <table className="br-table">
          <thead>
            <tr>
              <th>Month</th>
              <th>DSA</th>
              <th>LAN</th>
              <th>Bank</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id}>
                <td className="small">{r.month}</td>
                <td>
                  {r.dsaName}
                  <div className="muted small mono">{r.dsaCode}</div>
                  <div className="muted small">{r.dsaEmail ?? "no email"}</div>
                </td>
                <td className="mono">{r.lan}</td>
                <td>{r.bank}</td>
                <td>₹{r.amount.toLocaleString("en-IN")}</td>
                <td className="small">
                  {r.status}
                  {r.paidDate && <div className="muted">paid {r.paidDate}</div>}
                  {r.utr && <div className="muted">UTR {r.utr}</div>}
                  {r.holdReason && <div className="muted">{r.holdReason}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
