/**
 * The bank rules library (one page per bank, kept by Banking Alliance, with dated versions) and the Collections
 * invoice and receipt tracker (one row per bank per month). Who can change what is decided on the server; these
 * screens only hide what a person can't do.
 */
import { requestCreative } from "./Branding";
import { useEffect, useState } from "react";
import { api, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, Pill, errText, fmtTime } from "../shared/ui";

type Page = NonNullable<ResultOf<"banks.get">>["page"];
type GridRow = Page["payoutGrid"][number];
type Contact = Page["contacts"][number];
type TrackerList = ResultOf<"tracker.list">;
type TrackerRow = TrackerList["rows"][number];

const rs = (n: number | null | undefined) => (n == null ? "—" : `₹${n.toLocaleString("en-IN")}`);
const day = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "—";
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

// ---------- Bank rules library ----------

export function BanksScreen() {
  const part = useHashPart("banks");
  const [id, v] = part.split(":v");
  if (id === "new") return <BankEditor onDone={(newId) => go(newId ? `#banks:${newId}` : "#banks:rules")} />;
  if (id === "rules") return <BankList />;
  if (id) return <BankPage id={id} version={v ? Number(v) : undefined} />;
  return <PayoutCatalog />;
}

/** Banks opens on the payout catalog (#banks); the bank rules pages are next to it (#banks:rules). */
function BanksSwitch({ on }: { on: "catalog" | "rules" }) {
  return (
    <div className="tabs" role="tablist" aria-label="Banks">
      <button role="tab" aria-selected={on === "catalog"} className={on === "catalog" ? "tab on" : "tab"} onClick={() => go("#banks")}>
        Payout catalog
      </button>
      <button role="tab" aria-selected={on === "rules"} className={on === "rules" ? "tab on" : "tab"} onClick={() => go("#banks:rules")}>
        Bank rules
      </button>
    </div>
  );
}

// ---------- Payout catalog ----------

/**
 * The payout catalog moved here from nbloans-catalog.vercel.app: NoBroker, 3rd party (FinWizz) and CarDekho vehicle
 * loans. It is its own page (/catalog/, served by the Worker) shown in a frame, and reads its data with this
 * person's NB 360 sign-in. Downloads and the change log show for super admins only; the Worker enforces it.
 */
function PayoutCatalog() {
  return (
    <section className="stack">
      <BanksSwitch on="catalog" />
      {/* Height and pop-up placement are managed from inside the frame (static/catalog/nb360-bridge.js). */}
      <div>
        <iframe src="/catalog/" title="Payout catalog" style={{ display: "block", width: "100%", height: "calc(100vh - 190px)", border: 0, background: "transparent" }} />
      </div>
    </section>
  );
}

type RuleBank = ResultOf<"catalog.rules">["banks"][number];
const SOURCES = ["NoBroker", "3rd party", "CarDekho"] as const;

/**
 * Every lender in the three catalogs (NoBroker, 3rd party and CarDekho vehicle loans) with only what Bank rules needs:
 * payout, location and the full payout conditions. The NoBroker part is copied from the BA team's sheet every 15 minutes.
 */
function BankPayouts() {
  const r = useQuery(api.catalog.rules, {});
  const [q, setQ] = useState("");
  const [source, setSource] = useState("");
  const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const shown: RuleBank[] = (r?.banks ?? [])
    .filter((b) => !source || b.source === source)
    .map((b) => ({ ...b, items: b.items.filter((i) => words.every((w) => `${b.bank} ${b.source} ${b.kind} ${i.product} ${i.payout} ${i.location} ${i.conditions}`.toLowerCase().includes(w))) }))
    .filter((b) => b.items.length);
  const rows = shown.reduce((n, b) => n + b.items.length, 0);
  return (
    <section className="stack">
      <div>
        <h1>Bank rules</h1>
        <p className="muted">
          Payout, location and full payout conditions for every lender: the NoBroker catalog, 3rd party and CarDekho vehicle loans. Change the NoBroker part in the
          BA team's sheet; NB 360 copies it every 15 minutes.
        </p>
      </div>
      <div className="bar">
        <input className="search" value={q} placeholder="Search bank, product, city or condition · commas for several" onChange={(e) => setQ(e.target.value)} aria-label="Search bank rules" />
        {r?.sourceSyncedAt ? <span className="muted small">Sheet updated {fmtTime(r.sourceSyncedAt)}</span> : null}
      </div>
      <div className="chips" role="group" aria-label="Catalog">
        <button className={!source ? "chip on" : "chip"} onClick={() => setSource("")}>All catalogs</button>
        {SOURCES.map((s) => (
          <button key={s} className={source === s ? "chip on" : "chip"} onClick={() => setSource(source === s ? "" : s)}>
            {s === "CarDekho" ? "CarDekho vehicle loans" : s === "NoBroker" ? "NoBroker catalog" : "3rd party"}
          </button>
        ))}
      </div>
      {r === undefined ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p className="muted small">
            {shown.length} {shown.length === 1 ? "lender" : "lenders"} · {rows} {rows === 1 ? "row" : "rows"}
          </p>
          {shown.map((b) => (
            <details key={`${b.source}:${b.bank}`} className="card" open={shown.length <= 3}>
              <summary>
                <b>{b.bank}</b>
                <span className="muted small">
                  {" "}
                  · {b.source === "CarDekho" ? "CarDekho vehicle loans" : b.source === "NoBroker" ? "NoBroker catalog" : "3rd party"}
                  {b.kind ? ` · ${b.kind === "NBFC" ? "NBFC" : `${b.kind} bank`}` : ""} · {b.items.length} {b.items.length === 1 ? "row" : "rows"}
                </span>
              </summary>
              <div className="table-wrap">
                <table className="tbl rules-tbl">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Payout</th>
                      <th>Location</th>
                      <th>Payout conditions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.items.map((i, n) => (
                      <tr key={n}>
                        <td>
                          {i.product || "—"}
                          {b.source === "NoBroker" && (
                            <div>
                              <button
                                className="linkish small"
                                onClick={() =>
                                  requestCreative({
                                    bank: b.bank,
                                    title: `${b.bank}: ${i.product}`.slice(0, 120),
                                    brief: [`Lender: ${b.bank}`, i.product && `Product: ${i.product}`, i.payout && `Payout: ${i.payout}`, i.location && `Cities: ${i.location}`, "", "What it should say: "]
                                      .filter((x): x is string => typeof x === "string")
                                      .join("\n"),
                                  })
                                }
                              >
                                Request a creative
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="pre">{i.payout || "—"}</td>
                        <td className="pre">{i.location || "Not stated"}</td>
                        <td className="pre">{i.conditions || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
          {!shown.length && <Empty>Nothing matches. Try fewer words.</Empty>}
        </>
      )}
    </section>
  );
}

function BankList() {
  return (
    <div className="stack">
      <BanksSwitch on="rules" />
      <BankPayouts />
      <BankPages />
    </div>
  );
}

function BankPages() {
  const [search, setSearch] = useState("");
  const r = useQuery(api.banks.list, { search });
  return (
    <section className="stack">
      <div>
        <h2>Bank pages</h2>
        <p className="muted">
          Banking Alliance's own notes per bank: payout grid, caps, eligibility and conditions, documents and contacts. Kept by Banking Alliance; every change is saved as a version, and
          CRM and Payouts are told.
        </p>
      </div>
      <div className="bar">
        <input className="search" value={search} placeholder="Search banks, products and rules" onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
        {r?.canEdit && (
          <button className="btn primary" onClick={() => go("#banks:new")}>
            Add a bank
          </button>
        )}
      </div>
      {r === undefined ? (
        <Empty>Loading…</Empty>
      ) : r.rows.length === 0 ? (
        <Empty>{search ? "Nothing matches." : "No bank pages yet."}</Empty>
      ) : (
        <div className="tbl-wrap card">
          <table className="tbl clickable">
            <thead>
              <tr>
                <th>Bank</th>
                <th>Products in the grid</th>
                <th>Shown to VHs</th>
                <th>Version</th>
                <th>Last changed</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((b) => (
                <tr key={b._id} onClick={() => go(`#banks:${b._id}`)}>
                  <td>
                    <strong>{b.bank}</strong>
                  </td>
                  <td className="small">{b.products.join(", ") || <span className="muted">No grid yet</span>}</td>
                  <td className="small">{b.vhSummary ? "Summary" : <span className="muted">No</span>}</td>
                  <td>{b.version}</td>
                  <td className="small">
                    {fmtTime(b.updatedAt)}
                    <div className="muted">{b.updatedBy}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Section({ title, body }: { title: string; body: string }) {
  if (!body.trim()) return null;
  return (
    <div className="card stack-sm">
      <h3>{title}</h3>
      <p className="pre">{body}</p>
    </div>
  );
}

function BankPage({ id, version }: { id: string; version?: number }) {
  const r = useQuery(api.banks.get, { id, version });
  const [editing, setEditing] = useState(false);
  if (r === undefined) return <Empty>Loading…</Empty>;
  if (r === null) return <Empty>Bank page not found.</Empty>;
  const p = r.page;
  if (editing) return <BankEditor page={p} base={r.current} onDone={() => setEditing(false)} />;
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#banks:rules")}>
        ← All banks
      </button>
      <div className="bar">
        <div>
          <h1>{p.bank}</h1>
          <p className="muted">
            Version {p.version} · {r.viewingOld ? "saved" : "last changed"} {fmtTime(p.updatedAt)} by {p.updatedBy}
          </p>
        </div>
        {r.canEdit && !r.viewingOld && (
          <button className="btn" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
      {r.viewingOld && (
        <div className="note" role="status">
          You're looking at version {p.version}, an older one.{" "}
          <button className="linkish" onClick={() => go(`#banks:${id}`)}>
            Go to the current version ({r.current})
          </button>
        </div>
      )}
      <div className="split ticket-split">
        <div className="stack">
          <div className="card stack-sm">
            <h3>Payout grid</h3>
            {p.payoutGrid.length ? (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Condition</th>
                    <th>Payout</th>
                  </tr>
                </thead>
                <tbody>
                  {p.payoutGrid.map((g, i) => (
                    <tr key={i}>
                      <td>{g.product}</td>
                      <td className="small">
                        {g.condition || "—"}
                        {g.note && <div className="muted">{g.note}</div>}
                      </td>
                      <td>
                        <strong>{g.rate}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted small">No grid yet.</p>
            )}
          </div>
          <Section title="Caps" body={p.caps} />
          <Section title="Eligibility" body={p.eligibility} />
          <Section title="Conditions" body={p.conditions} />
          <Section title="Documents" body={p.documents} />
          {p.contacts.length > 0 && (
            <div className="card stack-sm">
              <h3>Contacts</h3>
              <ul className="recent">
                {p.contacts.map((c, i) => (
                  <li key={i} className="small">
                    <strong>{c.name}</strong>
                    {c.role && <span className="muted"> · {c.role}</span>}
                    <div>{[c.phone, c.email].filter(Boolean).join(" · ")}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="card stack-sm">
            <h3>What VHs see in VH360</h3>
            {p.vhSummary ? <p className="pre">{p.vhSummary}</p> : <p className="muted small">Nothing: this bank isn't shown to VHs.</p>}
          </div>
        </div>
        <div className="card stack-sm">
          <h3>Versions</h3>
          <ul className="recent">
            {r.history.map((h) => (
              <li key={h.version} className="small">
                <button className="linkish" onClick={() => go(h.version === r.current ? `#banks:${id}` : `#banks:${id}:v${h.version}`)}>
                  Version {h.version}
                </button>
                {h.version === p.version && <span className="muted"> (shown)</span>}
                <div>{h.note}</div>
                {h.changed.length > 0 && h.version > 1 && <div className="muted">Changed: {h.changed.join(", ")}</div>}
                <div className="muted">
                  {h.by}, {fmtTime(h.at)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

const blankGrid = (): GridRow => ({ product: "", condition: "", rate: "", note: "" });
const blankContact = (): Contact => ({ name: "", role: "", phone: "", email: "" });

function BankEditor({ page, base, onDone }: { page?: Page; base?: number; onDone: (id?: string) => void }) {
  const save = useMutation(api.banks.save);
  const [bank, setBank] = useState(page?.bank ?? "");
  const [grid, setGrid] = useState<GridRow[]>(page?.payoutGrid.length ? page.payoutGrid : [blankGrid()]);
  const [contacts, setContacts] = useState<Contact[]>(page?.contacts.length ? page.contacts : [blankContact()]);
  const [t, setT] = useState({
    caps: page?.caps ?? "",
    eligibility: page?.eligibility ?? "",
    conditions: page?.conditions ?? "",
    documents: page?.documents ?? "",
    vhSummary: page?.vhSummary ?? "",
  });
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const setText = (k: keyof typeof t) => (e: { target: { value: string } }) => setT({ ...t, [k]: e.target.value });
  const setRow = <R,>(rows: R[], set: (r: R[]) => void, i: number, k: keyof R) => (e: { target: { value: string } }) =>
    set(rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  return (
    <section className="stack form-narrow">
      <h1>{page ? `Edit ${page.bank}` : "Add a bank"}</h1>
      <label>
        Bank
        <input value={bank} placeholder="HDFC Bank" onChange={(e) => setBank(e.target.value)} />
      </label>
      <div className="card stack-sm">
        <h3>Payout grid</h3>
        {grid.map((g, i) => (
          <div key={i} className="grid-row">
            <input aria-label="Product" placeholder="Product (Home loan)" value={g.product} onChange={setRow(grid, setGrid, i, "product")} />
            <input aria-label="Condition" placeholder="Condition (loan ₹30–75 lakh)" value={g.condition} onChange={setRow(grid, setGrid, i, "condition")} />
            <input aria-label="Payout" placeholder="Payout (0.60%)" value={g.rate} onChange={setRow(grid, setGrid, i, "rate")} />
            <input aria-label="Note" placeholder="Note" value={g.note} onChange={setRow(grid, setGrid, i, "note")} />
            <button className="btn ghost small" aria-label="Remove row" onClick={() => setGrid(grid.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <div className="actions start">
          <button className="btn ghost small" onClick={() => setGrid([...grid, blankGrid()])}>
            Add a row
          </button>
        </div>
      </div>
      <label>
        Caps
        <textarea rows={3} value={t.caps} onChange={setText("caps")} />
      </label>
      <label>
        Eligibility
        <textarea rows={4} value={t.eligibility} onChange={setText("eligibility")} />
      </label>
      <label>
        Conditions
        <textarea rows={4} value={t.conditions} onChange={setText("conditions")} />
      </label>
      <label>
        Documents
        <textarea rows={3} value={t.documents} onChange={setText("documents")} />
      </label>
      <div className="card stack-sm">
        <h3>Contacts</h3>
        {contacts.map((c, i) => (
          <div key={i} className="grid-row">
            <input aria-label="Name" placeholder="Name" value={c.name} onChange={setRow(contacts, setContacts, i, "name")} />
            <input aria-label="Role" placeholder="Role (CPC, alliance desk)" value={c.role} onChange={setRow(contacts, setContacts, i, "role")} />
            <input aria-label="Phone" placeholder="Phone" value={c.phone} onChange={setRow(contacts, setContacts, i, "phone")} />
            <input aria-label="Email" placeholder="Email" value={c.email} onChange={setRow(contacts, setContacts, i, "email")} />
            <button className="btn ghost small" aria-label="Remove contact" onClick={() => setContacts(contacts.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <div className="actions start">
          <button className="btn ghost small" onClick={() => setContacts([...contacts, blankContact()])}>
            Add a contact
          </button>
        </div>
      </div>
      <label>
        What VHs see <span className="muted">(a short summary for VH360; leave it empty to keep this bank out of VH360)</span>
        <textarea rows={3} value={t.vhSummary} onChange={setText("vhSummary")} />
      </label>
      {page && (
        <label>
          What changed <span className="muted">(CRM and Payouts get this with the update)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!bank.trim() || (!!page && !note.trim())}
          onClick={async () => {
            setErr("");
            try {
              const r = await save({ id: page?._id, bank, payoutGrid: grid, contacts, ...t, note, baseVersion: base });
              onDone(r.id);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {page ? "Save as a new version" : "Add the bank"}
        </button>
        <button className="btn ghost" onClick={() => onDone(page?._id)}>
          Cancel
        </button>
      </div>
    </section>
  );
}

// ---------- Collections tracker ----------

const statusTone = (r: TrackerRow) => (r.status === "received" ? "ok" : r.overdue ? "bad" : r.status === "not_raised" ? "plain" : "wait");

export function CollectionsScreen() {
  const part = useHashPart("collections");
  if (part === "new") return <TrackerForm onDone={(id) => go(id ? `#collections:${id}` : "#collections")} />;
  if (part) return <TrackerDetail id={part} />;
  return <TrackerListScreen />;
}

function TrackerListScreen() {
  const [month, setMonth] = useState("");
  const [bank, setBank] = useState("");
  const [view, setView] = useState<"open" | "all">("all");
  const [search, setSearch] = useState("");
  const r = useQuery(api.tracker.list, { month, bank, view, search });
  return (
    <section className="stack">
      <div>
        <h1>Collections tracker</h1>
        <p className="muted">
          One row per bank per month: the invoice, what came in, and the MIS cases it covers. Kept by Collections and Banking Alliance; Payouts can check here before
          raising a ticket. Copies to the NB360 sheet.
        </p>
      </div>
      {r && (
        <div className="tiles">
          <div className="tile static">
            <span className="tile-label">Invoiced</span>
            <span className="tile-value">{rs(r.summary.invoiced)}</span>
          </div>
          <div className="tile static">
            <span className="tile-label">Received</span>
            <span className="tile-value">{rs(r.summary.received)}</span>
          </div>
          <div className={`tile static ${r.summary.outstanding ? "wait" : ""}`}>
            <span className="tile-label">Still to come</span>
            <span className="tile-value">{rs(r.summary.outstanding)}</span>
          </div>
          <div className={`tile static ${r.summary.overdue ? "bad" : ""}`}>
            <span className="tile-label">Out over 45 days</span>
            <span className="tile-value">{r.summary.overdue}</span>
          </div>
        </div>
      )}
      <div className="bar">
        <div className="actions start">
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            <option value="">All months</option>
            {r?.months.map((m) => (
              <option key={m.month} value={m.month}>
                {m.label}
              </option>
            ))}
          </select>
          <select value={bank} onChange={(e) => setBank(e.target.value)} aria-label="Bank">
            <option value="">All banks</option>
            {r?.banks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <div className="chips" role="tablist">
            {(
              [
                ["all", "All"],
                ["open", "Not fully received"],
              ] as const
            ).map(([v, l]) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chip on" : "chip"} onClick={() => setView(v)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="actions">
          <input className="search" value={search} placeholder="LAN, invoice number or UTR" onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          {r?.canEdit && (
            <button className="btn primary" onClick={() => go("#collections:new")}>
              Add a month
            </button>
          )}
        </div>
      </div>
      {r === undefined ? (
        <Empty>Loading…</Empty>
      ) : r.rows.length === 0 ? (
        <Empty>{search || month || bank ? "Nothing matches." : "No rows yet."}</Empty>
      ) : (
        <div className="tbl-wrap card">
          <table className="tbl clickable">
            <thead>
              <tr>
                <th>Bank</th>
                <th>Month</th>
                <th>Invoice</th>
                <th>Invoiced</th>
                <th>Received</th>
                <th>Still to come</th>
                <th>Cases</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((c) => (
                <tr key={c._id} onClick={() => go(`#collections:${c._id}`)}>
                  <td>
                    <strong>{c.bank}</strong>
                  </td>
                  <td>{c.monthLabel}</td>
                  <td className="small">
                    {c.invoiceNo ? <span className="mono">{c.invoiceNo}</span> : <span className="muted">—</span>}
                    {c.invoiceDate && <div className={c.overdue ? "late" : "muted"}>{day(c.invoiceDate)}</div>}
                  </td>
                  <td>{rs(c.invoiceAmount)}</td>
                  <td className="small">
                    {rs(c.receivedAmount)}
                    {c.receivedDate && <div className="muted">{day(c.receivedDate)}</div>}
                  </td>
                  <td className={c.outstanding && c.outstanding > 0 ? "" : "muted"}>{c.outstanding == null ? "—" : rs(c.outstanding)}</td>
                  <td>{c.lans.length}</td>
                  <td>
                    <Pill tone={statusTone(c)}>{c.statusLabel}</Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function TrackerDetail({ id }: { id: string }) {
  const r = useQuery(api.tracker.get, { id });
  const [editing, setEditing] = useState(false);
  if (r === undefined) return <Empty>Loading…</Empty>;
  if (r === null) return <Empty>Row not found.</Empty>;
  const c = r.row;
  if (editing) return <TrackerForm row={c} onDone={() => setEditing(false)} />;
  return (
    <section className="stack">
      <button className="btn ghost back" onClick={() => go("#collections")}>
        ← Collections tracker
      </button>
      <div className="bar">
        <div>
          <h1>
            {c.bank}, {c.monthLabel}
          </h1>
          <p className="muted">
            Last changed {fmtTime(c.updatedAt)} by {c.updatedBy}
          </p>
        </div>
        <div className="actions">
          <Pill tone={statusTone(c)}>{c.statusLabel}</Pill>
          {r.canEdit && (
            <button className="btn" onClick={() => setEditing(true)}>
              Update
            </button>
          )}
        </div>
      </div>
      <div className="split ticket-split">
        <div className="stack">
          <div className="card">
            <dl className="details">
              <div>
                <dt>Invoice</dt>
                <dd>
                  {c.invoiceNo ? <span className="mono">{c.invoiceNo}</span> : "Not raised"}
                  {c.invoiceDate && <>, {day(c.invoiceDate)}</>}
                  {c.overdue && <span className="late"> · out over 45 days</span>}
                </dd>
              </div>
              <div>
                <dt>Invoiced</dt>
                <dd>{rs(c.invoiceAmount)}</dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>
                  {rs(c.receivedAmount)}
                  {c.receivedDate && <>, {day(c.receivedDate)}</>}
                  {c.bankRef && <div className="mono small">{c.bankRef}</div>}
                </dd>
              </div>
              <div>
                <dt>Still to come</dt>
                <dd>{c.outstanding == null ? "—" : c.outstanding < 0 ? `${rs(-c.outstanding)} more than invoiced` : rs(c.outstanding)}</dd>
              </div>
            </dl>
            {c.note && <p className="pre small">{c.note}</p>}
          </div>
          <div className="card stack-sm">
            <h3>Cases covered ({c.lans.length})</h3>
            {c.lans.length ? <p className="mono small">{c.lans.join(", ")}</p> : <p className="muted small">No LANs listed yet.</p>}
          </div>
        </div>
        <div className="card stack-sm">
          <h3>History</h3>
          <ul className="recent">
            {r.log.map((l) => (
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
      </div>
    </section>
  );
}

function TrackerForm({ row, onDone }: { row?: TrackerRow; onDone: (id?: string) => void }) {
  const save = useMutation(api.tracker.save);
  const list = useQuery(api.tracker.list, { view: "all" });
  const [f, setF] = useState({
    bank: row?.bank ?? "",
    month: row?.month ?? "",
    invoiceNo: row?.invoiceNo ?? "",
    invoiceDate: row?.invoiceDate ?? "",
    invoiceAmount: row?.invoiceAmount != null ? String(row.invoiceAmount) : "",
    receivedAmount: row?.receivedAmount != null ? String(row.receivedAmount) : "",
    receivedDate: row?.receivedDate ?? "",
    bankRef: row?.bankRef ?? "",
    lans: row?.lans.join("\n") ?? "",
    status: row?.status ?? "not_raised",
    note: row?.note ?? "",
  });
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const raised = f.status !== "not_raised";
  const money = f.status === "part_received" || f.status === "received";
  const lanCount = new Set(f.lans.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)).size;
  return (
    <section className="stack form-narrow">
      <h1>{row ? `${row.bank}, ${row.monthLabel}` : "Add a month"}</h1>
      <div className="detail-row">
        <label>
          Bank
          <input list="tracker-banks" value={f.bank} onChange={set("bank")} />
          <datalist id="tracker-banks">
            {list?.banks.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
        <label>
          Month the invoice covers
          <input type="month" max={list?.thisMonth} value={f.month} onChange={set("month")} />
        </label>
      </div>
      <label>
        Status
        <select value={f.status} onChange={set("status")}>
          {list?.statuses.map((s) => (
            <option key={s.code} value={s.code}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      {raised && (
        <div className="detail-row">
          <label>
            Invoice number
            <input value={f.invoiceNo} onChange={set("invoiceNo")} />
          </label>
          <label>
            Invoice date
            <input type="date" value={f.invoiceDate} onChange={set("invoiceDate")} />
          </label>
          <label>
            Amount invoiced (₹)
            <input inputMode="decimal" value={f.invoiceAmount} onChange={set("invoiceAmount")} />
          </label>
        </div>
      )}
      {money && (
        <div className="detail-row">
          <label>
            Amount received (₹)
            <input inputMode="decimal" value={f.receivedAmount} onChange={set("receivedAmount")} />
          </label>
          <label>
            Date received
            <input type="date" value={f.receivedDate} onChange={set("receivedDate")} />
          </label>
          <label>
            Bank reference (UTR)
            <input value={f.bankRef} onChange={set("bankRef")} />
          </label>
        </div>
      )}
      <label>
        Cases covered <span className="muted">(LANs, one per line or comma-separated; {lanCount} so far)</span>
        <textarea rows={4} className="mono" value={f.lans} onChange={set("lans")} />
      </label>
      <label>
        Note {f.status !== "part_received" && <span className="muted">(optional)</span>}
        <textarea rows={2} value={f.note} onChange={set("note")} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={!f.bank.trim() || !f.month}
          onClick={async () => {
            setErr("");
            try {
              const r = await save({
                ...f,
                id: row?._id,
                invoiceNo: raised ? f.invoiceNo : "",
                invoiceDate: raised ? f.invoiceDate : "",
                invoiceAmount: raised ? f.invoiceAmount : "",
                receivedAmount: money ? f.receivedAmount : "",
                receivedDate: money ? f.receivedDate : "",
                bankRef: money ? f.bankRef : "",
              });
              onDone(r.id);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          Save
        </button>
        <button className="btn ghost" onClick={() => onDone(row?._id)}>
          Cancel
        </button>
      </div>
    </section>
  );
}
