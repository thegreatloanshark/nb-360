import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { ClerkProvider, Show, SignIn, useAuth, useClerk } from "@clerk/react";
import qrcode from "qrcode-generator";
import "../../src/shared/styles.css";
import "./dsa.css";
import "./vh.css";
import { installInspectDeterrent } from "../../src/shared/deterrent";
import { Pill, fmtTime } from "../../src/shared/ui";
import { FileList, FilePicker, type Uploaded } from "../../src/shared/files";
import { INDIA_CITIES } from "../../src/shared/indiaCities";
import { CloseForm, ReopenForm, DsaCode, Pnr } from "./dsaParts";
import type { vhHandlers } from "../../worker/dsa";
import type { vhBrandingHandlers } from "../../worker/branding";
import { BrandingForm, BrandingRows, BrandingStatus, prefillFromCatalog, type BrandingOptions, type BrandingPrefill } from "../../src/shared/branding";
import { DEMO, demoVh, withDemoBar } from "../../src/shared/demo";
import { Catalog, type CatalogData } from "../../src/shared/Catalog";

/**
 * VH360 · DSA desk (/vh360). VHs sign in with the same Clerk account they use for NB Referrals. A VH sees every
 * query their DSAs raised through the VH's help link, replies to NoBroker Loans, raises a query for a DSA, closes
 * and rates resolved queries, and answers what NoBroker Loans asks one of their DSAs.
 */
installInspectDeterrent();

type H = typeof vhHandlers & typeof vhBrandingHandlers;
type Res<N extends keyof H> = Awaited<ReturnType<H[N]>>;
type Me = Res<"vh.me">;
type View = Res<"vh.get">;
type Row = Res<"vh.list">[number];

// Local development: /vh360?devvh=DSA00102006 acts as that VH. The demo build: the VH picked in the demo bar.
// (Only a local or demo Worker honours this.)
const DEV_VH = DEMO ? demoVh() : location.hostname === "localhost" ? new URLSearchParams(location.search).get("devvh") : null;

let getToken: () => Promise<string | null> = async () => null;
async function authHeaders(): Promise<Record<string, string>> {
  if (DEV_VH) return { "x-dev-vh": DEV_VH };
  const t = await getToken();
  return t ? { authorization: `Bearer ${t}` } : {};
}
async function call<N extends keyof H>(name: N, args: Parameters<H[N]>[1] | Record<string, never> = {}): Promise<Res<N>> {
  const r = await fetch(`/vh-api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(args),
  });
  const body = (await r.json().catch(() => ({}))) as { data?: Res<N>; error?: string };
  if (!r.ok || body.error) throw new Error(body.error ?? "Something went wrong. Try again.");
  return body.data as Res<N>;
}
const fileHeaders = async () => ({ "x-vh": "1", ...(await authHeaders()) });
const claims = (f: Uploaded[]) => f.map((x) => ({ id: x.id, claim: x.claim }));

// ---------- Sign-in ----------

function TokenBridge({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!auth.isLoaded) return;
    getToken = () => auth.getToken();
    setReady(true);
  }, [auth.getToken, auth.isLoaded]);
  return ready ? <>{children}</> : <div className="centered">Loading…</div>;
}

function Root() {
  if (DEV_VH) return <App />;
  return (
    <>
      <Show when="signed-out">
        <div className="centered">
          <h1>VH360 · DSA desk</h1>
          <p className="muted">For Vertical Heads. Sign in with the account you use for NB Referrals.</p>
          <SignIn routing="hash" withSignUp={false} forceRedirectUrl="/vh360" />
        </div>
      </Show>
      <Show when="signed-in">
        <TokenBridge>
          <App />
        </TokenBridge>
      </Show>
    </>
  );
}

function SignOut() {
  const { signOut } = useClerk();
  return (
    <button className="btn small" onClick={() => void signOut({ redirectUrl: "/vh360" })}>
      Sign out
    </button>
  );
}

// ---------- The desk ----------

type Tab = "queries" | "raise" | "link" | "banks" | "branding" | "creatives";
const refFromHash = () => (/^#(DSAT\d{6}-[A-Z0-9]{6})$/i.exec(location.hash)?.[1] ?? "").toUpperCase();

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<Tab>("queries");
  const [ref, setRef] = useState(refFromHash());
  // "Request a creative" on a lender in Banks & payouts opens the Branding form with it filled in.
  const [prefill, setPrefill] = useState<BrandingPrefill | null>(null);
  const reload = () => call("vh.me").then(setMe, (e) => setErr((e as Error).message));
  useEffect(() => {
    void reload();
    const on = () => setRef(refFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const open = (r: string) => {
    location.hash = r;
    setTab("queries");
  };

  if (err)
    return (
      <div className="centered">
        <h1>No access to VH360</h1>
        <p className="muted">{err}</p>
        {!DEV_VH && <SignOut />}
      </div>
    );
  if (!me) return <div className="centered">Loading…</div>;

  return (
    <div className="vh">
      <header className="vh-top">
        <div>
          <div className="brand">
            NoBroker <span>Loans</span> · VH360
          </div>
          <div className="muted small">DSA desk</div>
        </div>
        <div className="who">
          <span className="small">
            {me.name} <span className="muted">· {me.email}</span>
          </span>
          {!DEV_VH && <SignOut />}
        </div>
      </header>

      {/* Open outages (a bank portal, PAN verification): tell DSAs who call about them. */}
      {me.incidents.map((i) => (
        <div key={i.no} className="note vh-incident" role="status">
          <strong>Known issue: {i.affects}.</strong> {i.title}, since {fmtTime(i.since)}. NoBroker Loans is on it.
          {i.workaround && <div>Meanwhile: {i.workaround}</div>}
        </div>
      ))}

      <nav className="tabs" role="tablist">
        {(
          [
            ["queries", "Your DSAs' queries"],
            ["raise", "Raise for a DSA"],
            ["link", "Your DSA help link"],
            ["branding", `Creative requests${me.branding.waiting ? ` (${me.branding.waiting} to send on)` : ""}`],
            ["creatives", `Creatives${me.branding.newCreatives ? ` (${me.branding.newCreatives} new)` : ""}`],
            ["banks", "Banks & payouts"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "tab on" : "tab"}
            onClick={() => {
              setTab(id);
              setPrefill(null);
              if (id !== "queries" && ref) history.replaceState(null, "", location.pathname + location.search);
              if (id !== "queries") setRef("");
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "queries" &&
        (ref ? (
          <Detail
            refNo={ref}
            filesEnabled={me.filesEnabled}
            onBack={() => {
              history.replaceState(null, "", location.pathname + location.search);
              setRef("");
              void reload();
            }}
          />
        ) : (
          <Queries me={me} onOpen={open} />
        ))}
      {tab === "raise" && <Raise me={me} onOpen={open} onRaised={() => void reload()} />}
      {tab === "link" && <HelpLink me={me} />}
      {tab === "banks" && <Banks me={me} onRequest={(p) => (setPrefill(p), setTab("branding"))} />}
      {tab === "branding" && <VhBranding key={prefill ? "prefill" : "plain"} prefill={prefill} onChanged={() => void reload()} />}
      {tab === "creatives" && <Creatives onSeen={() => void reload()} />}
    </div>
  );
}

/** Creative requests to Branding: the VH's own, and their DSAs' (raised on the help link), which the VH follows. */
function VhBranding({ prefill, onChanged }: { prefill: BrandingPrefill | null; onChanged: () => void }) {
  const [mode, setMode] = useState<"list" | "new" | string>(prefill ? "new" : "list");
  const [view, setView] = useState<"waiting" | "open" | "closed" | "all">("open");
  const [rows, setRows] = useState<Res<"vh.brandingList">["rows"] | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [opts, setOpts] = useState<BrandingOptions | null>(null);
  const [one, setOne] = useState<Res<"vh.brandingGet"> | null>(null);
  const [err, setErr] = useState("");
  const loadList = () =>
    call("vh.brandingList", { view }).then(
      (r) => (setRows(r.rows), setWaiting(r.waiting)),
      (e) => setErr((e as Error).message),
    );
  const loadOne = (id: string) => call("vh.brandingGet", { id }).then(setOne, (e) => setErr((e as Error).message));
  useEffect(() => {
    void call("vh.brandingOptions").then(setOpts, (e) => setErr((e as Error).message));
  }, []);
  useEffect(() => {
    setErr("");
    if (mode === "list") void loadList();
    else if (mode !== "new") void loadOne(mode);
  }, [mode, view]);
  const after = (p: Promise<unknown>) => p.then(() => (onChanged(), loadOne(mode)));

  if (err) return <div className="alert">{err}</div>;
  if (mode === "new") {
    if (!opts) return <p className="muted">Loading…</p>;
    return (
      <div className="stack">
        <button className="btn ghost back" onClick={() => setMode("list")}>
          ← Creative requests
        </button>
        <h2>Ask Branding for a creative</h2>
        <p className="muted">Branding sets the deadline once they've seen it. You'll see every step here.</p>
        <BrandingForm options={opts} prefill={prefill ?? undefined} onSubmit={async (f) => setMode((await call("vh.brandingCreate", f)).id)} />
      </div>
    );
  }
  if (mode !== "list") {
    if (!one || one.request.id !== mode) return <p className="muted">Loading…</p>;
    return (
      <div className="stack">
        <button className="btn ghost back" onClick={() => setMode("list")}>
          ← Creative requests
        </button>
        <BrandingStatus
          r={one.request}
          acts={
            one.mine
              ? {
                  accept: (x) => after(call("vh.brandingAccept", { id: mode, ...x })),
                  changes: (x) => after(call("vh.brandingChanges", { id: mode, ...x })),
                  revise: (x) => after(call("vh.brandingRevise", { id: mode, ...x })),
                }
              : undefined
          }
          notMine="Your DSA accepts it or asks for changes from their status page, with their reference number."
          vhDecide={
            one.request.raisedKind === "dsa"
              ? {
                  sendOn: (note) => after(call("vh.brandingSendOn", { id: mode, note })),
                  decline: (note) => after(call("vh.brandingDecline", { id: mode, note })),
                }
              : undefined
          }
        />
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="card-head">
        <p className="muted" style={{ margin: 0 }}>
          Posters, decks, videos and more from Branding. Your DSAs can ask too, on your help link: their requests wait here for you to send on to Branding.
        </p>
        <button className="btn primary" onClick={() => setMode("new")}>
          New request
        </button>
      </div>
      <div className="pills" role="tablist">
        {(["waiting", "open", "closed", "all"] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? "tab on" : "tab"} onClick={() => setView(v)}>
            {v === "waiting" ? `To send on${waiting ? ` (${waiting})` : ""}` : v === "open" ? "Open" : v === "closed" ? "Closed" : "All"}
          </button>
        ))}
      </div>
      {!rows ? <p className="muted">Loading…</p> : <BrandingRows rows={rows} onOpen={setMode} showRaiser vhSide />}
    </div>
  );
}

/** Creatives: what Branding shared with all VHs and published Socials posts (from CreateVE), then this VH's and their DSAs' own. */
function Creatives({ onSeen }: { onSeen: () => void }) {
  const [d, setD] = useState<Res<"vh.creatives"> | null>(null);
  const [err, setErr] = useState("");
  const [kind, setKind] = useState<"" | "creative" | "post">("");
  useEffect(() => {
    call("vh.creatives").then((r) => (setD(r), onSeen()), (e) => setErr((e as Error).message));
  }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  const shared = d.shared.filter((x) => !kind || x.kind === kind);
  return (
    <div className="stack">
      <p className="muted">
        Posters, decks and videos Branding has shared with every VH, and NoBroker Loans' published posts to reshare. Use them with your DSAs as they are.
      </p>
      <div className="pills" role="tablist">
        {(
          [
            ["", "Everything"],
            ["creative", "Creatives"],
            ["post", "Social posts"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "tab on" : "tab"} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>
      {!shared.length && <p className="muted">Nothing shared yet.</p>}
      <div className="cr-grid">
        {shared.map((x) => (
          <div key={x.id} className="card stack-sm cr-item">
            {x.thumb && <img src={x.thumb} alt="" className="cr-thumb" loading="lazy" referrerPolicy="no-referrer" />}
            <div className="small muted">
              {x.detail} · {fmtTime(x.at)}
              {x.isNew && <span className="pill wait cr-new">New</span>}
            </div>
            <h3>{x.title}</h3>
            {x.caption && <p className="small pre cr-caption">{x.caption}</p>}
            <div className="br-links small">
              {x.links.map((l) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener">
                  {l.label}
                </a>
              ))}
            </div>
          </div>
        ))}
      </div>
      {d.own.length > 0 && (
        <>
          <h2>Made for you and your DSAs</h2>
          <div className="cr-grid">
            {d.own.map((x) => (
              <div key={x.id} className="card stack-sm cr-item">
                <div className="small muted">
                  <span className="mono">{x.no}</span> · {x.typeLabel} · {x.by} · delivered {fmtTime(x.at)}
                </div>
                <h3>{x.title}</h3>
                <div className="br-links small">
                  {x.links.map((l) => (
                    <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener">
                      {l.label}: open in Google Drive
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The bank catalog (payout conditions per bank and product), then Banking Alliance's short notes per bank. */
function Banks({ me, onRequest }: { me: Me; onRequest: (p: BrandingPrefill) => void }) {
  const [cat, setCat] = useState<CatalogData | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    call("vh.catalog").then(setCat, (e) => setErr((e as Error).message));
  }, []);
  const [q, setQ] = useState("");
  const shown = me.banks.filter((b) => !q || `${b.bank} ${b.summary}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="stack">
      {err && <div className="alert">{err}</div>}
      {!cat && !err ? <p className="muted">Loading…</p> : cat && (
          <Catalog
            data={cat}
            intro="Payout conditions for every bank and product, from the NB Catalog. Your DSAs see the same on your help link. Need a poster or deck for one? Use Request a creative."
            onRequest={(bank, p) => onRequest(prefillFromCatalog(bank, p))}
          />
        )}
      {me.banks.length > 0 && <h2>Notes from Banking Alliance</h2>}
      {me.banks.length > 3 && <input className="search" value={q} placeholder="Search notes" onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />}
      {shown.map((b) => (
        <div key={b.bank} className="card stack-sm">
          <h3>{b.bank}</h3>
          <p className="pre">{b.summary}</p>
          <p className="muted small">Updated {fmtTime(b.updatedAt)}. For anything not here, raise a query to CRM.</p>
        </div>
      ))}
      {me.banks.length > 0 && !shown.length && <p className="muted">Nothing matches.</p>}
    </div>
  );
}

function Queries({ me, onOpen }: { me: Me; onOpen: (ref: string) => void }) {
  const [view, setView] = useState<"waiting" | "open" | "closed" | "all">(me.counts.waiting ? "waiting" : "open");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      call("vh.list", { view, search }).then(setRows, (e) => setErr((e as Error).message));
    }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [view, search]);

  return (
    <div className="stack">
      <div className="vh-counts">
        <div className={`vh-count ${me.counts.waiting ? "hot" : ""}`}>
          <b>{me.counts.waiting}</b>
          <span className="muted small">waiting on you</span>
        </div>
        <div className="vh-count">
          <b>{me.counts.open}</b>
          <span className="muted small">open</span>
        </div>
        <div className={`vh-count ${me.counts.overdue ? "hot" : ""}`}>
          <b>{me.counts.overdue}</b>
          <span className="muted small">past NoBroker's target</span>
        </div>
      </div>
      <div className="vh-filters">
        {(
          [
            ["waiting", "Waiting on you"],
            ["open", "Open"],
            ["closed", "Closed"],
            ["all", "All"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={view === id ? "chip on" : "chip"} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search: DSAT number, subject, DSA name, code or mobile" />
      </div>
      {err && <div className="alert">{err}</div>}
      {rows === null && !err && <div className="muted">Loading…</div>}
      {rows?.length === 0 && (
        <div className="empty">
          {view === "waiting" ? "Nothing is waiting on you." : "No queries here yet. Share your DSA help link with your DSAs to get started."}
        </div>
      )}
      <div className="vh-rows">
        {rows?.map((r) => (
          <button key={r.ref} className="vh-row" onClick={() => onOpen(r.ref)}>
            <span>
              <span className="mono small muted">{r.no}</span> <span className="subj">{r.subject}</span>
              <br />
              <span className="small muted">
                {r.dsaName} · {r.dsaCode} · {fmtTime(r.lastActivity)}
              </span>
            </span>
            <span className="pills">
              {r.kind === "ask" && <Pill tone="plain">NoBroker asks</Pill>}
              {r.status === "closed" && <Pill tone="ok">Closed</Pill>}
              {r.waitingOnYou && r.status === "open" && <Pill tone="bad">Waiting on you</Pill>}
              {r.status === "resolved" && <Pill tone="bad">Answered: confirm</Pill>}
              {r.status === "open" && !r.waitingOnYou && <Pill tone="wait">Being checked</Pill>}
              {r.overdue && <Pill tone="bad">Past target</Pill>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const FROM_VH: Record<View["messages"][number]["from"], string> = { you: "You", dsa: "DSA", vh: "VH", nobroker: "NoBroker Loans" };

function Detail({ refNo, filesEnabled, onBack }: { refNo: string; filesEnabled: boolean; onBack: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [reply, setReply] = useState("");
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reopening, setReopening] = useState(false);
  useEffect(() => {
    setView(null);
    call("vh.get", { ref: refNo }).then(setView, (e) => setErr((e as Error).message));
  }, [refNo]);

  const send = async () => {
    setBusy(true);
    setErr("");
    try {
      setView(await call("vh.reply", { ref: refNo, body: reply, files: claims(files) }));
      setReply("");
      setFiles([]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const name = (from: View["messages"][number]["from"]) => (from === "dsa" ? `${view!.dsa.name} (DSA)` : FROM_VH[from]);
  return (
    <div className="stack">
      <button className="btn ghost back" onClick={onBack}>
        ← All queries
      </button>
      {err && <div className="alert">{err}</div>}
      {!view && !err && <div className="muted">Loading…</div>}
      {view && (
        <div className="card stack">
          <div className="card-head">
            <div>
              <div className="mono small muted">{view.ref}</div>
              <h2 className="dsa-subject">{view.subject}</h2>
              <div className="muted small">
                {view.category} · {view.kind === "ask" ? "NoBroker Loans asked" : `Raised by ${view.raisedBy === "you" ? "you" : "the DSA"}`} on{" "}
                {fmtTime(view.raisedAt)}
              </div>
            </div>
            <div className="pills">
              {view.status === "closed" && <Pill tone="ok">Closed</Pill>}
              {view.status === "resolved" && <Pill tone="bad">Answered: is it resolved?</Pill>}
              {view.status === "open" && view.waitingOn === "you" && <Pill tone="bad">Waiting on you</Pill>}
              {view.status === "open" && view.waitingOn === "nobroker" && <Pill tone="wait">Being checked</Pill>}
              {view.overdue && <Pill tone="bad">Past target</Pill>}
            </div>
          </div>
          <div className="vh-dsa small">
            <div>
              <span className="muted">DSA</span>
              {view.dsa.name}
            </div>
            <div>
              <span className="muted">DSA code</span>
              <span className="mono">{view.dsa.code}</span>
            </div>
            <div>
              <span className="muted">Mobile</span>
              <a href={`tel:${view.dsa.mobile}`}>{view.dsa.mobile}</a>
            </div>
            <div>
              <span className="muted">Email</span>
              {view.dsa.email}
            </div>
            <div>
              <span className="muted">City</span>
              {view.dsa.city}
            </div>
          </div>
          {view.status === "open" && view.kind === "query" && view.waitingOn === "nobroker" && (
            <div className="muted small">NoBroker Loans aims to answer by {fmtTime(view.answerBy)}.</div>
          )}
          {view.status === "open" && view.kind === "ask" && view.waitingOn === "you" && (
            <div className="muted small">
              NoBroker Loans needs an answer by {fmtTime(view.answerBy)}. Answer here, or share the reference with your DSA to answer themselves.
            </div>
          )}

          <div className="thread">
            <div className={`msg ${view.raisedBy === "nobroker" ? "handler" : "raiser"}`}>
              <div className="small muted">
                {view.raisedBy === "nobroker" ? "NoBroker Loans" : view.raisedBy === "you" ? "You" : `${view.dsa.name} (DSA)`} · {fmtTime(view.raisedAt)}
              </div>
              <div className="pre">{view.description}</div>
              {view.details.length > 0 && <div className="small muted">{view.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</div>}
              <FileList files={view.files} headers={fileHeaders} />
            </div>
            {view.messages.map((m, i) => (
              <div key={i} className={`msg ${m.from === "nobroker" ? "handler" : "raiser"}`}>
                <div className="small muted">
                  {name(m.from)} · {fmtTime(m.at)}
                </div>
                <div className="pre">{m.body}</div>
                <FileList files={m.files} headers={fileHeaders} />
              </div>
            ))}
          </div>

          {view.status === "resolved" && (
            <div className="muted small">NoBroker Loans says this is resolved. Close and rate it, or reply with what is still wrong.</div>
          )}
          {view.status !== "closed" && !closing && (
            <div className="stack-sm">
              <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to NoBroker Loans" />
              {filesEnabled && <FilePicker value={files} onChange={setFiles} disabled={busy} />}
              <div className="actions start">
                <button className="btn primary" disabled={busy || (!reply.trim() && !files.length)} onClick={() => void send()}>
                  Send reply
                </button>
                {view.canClose && (
                  <button className="btn" onClick={() => setClosing(true)}>
                    It's resolved: close and rate
                  </button>
                )}
              </div>
            </div>
          )}
          {view.status !== "closed" && closing && (
            <CloseForm
              speedLabel="How quickly did NoBroker Loans answer?"
              qualityLabel="How good was the answer?"
              onSubmit={async (r) => setView(await call("vh.close", { ref: refNo, ...r }))}
              onCancel={() => setClosing(false)}
            />
          )}
          {view.status === "closed" && view.rating && (
            <div className="muted small">
              Closed on {fmtTime(view.closedAt!)}, rated speed {view.rating.tat}/5 and quality {view.rating.quality}/5.
            </div>
          )}
          {view.canReopen && !reopening && (
            <div className="actions start">
              <button className="btn" onClick={() => setReopening(true)}>
                Not fixed? Reopen it
              </button>
            </div>
          )}
          {view.canReopen && reopening && (
            <ReopenForm onSubmit={async (reason) => (setView(await call("vh.reopen", { ref: refNo, reason })), setReopening(false))} onCancel={() => setReopening(false)} />
          )}
          <details className="small">
            <summary className="muted">Share with the DSA</summary>
            <Pnr refNo={view.ref} note="The DSA can check this query, reply and close it with this reference at the DSA help desk." />
          </details>
        </div>
      )}
    </div>
  );
}

type Dsa = { name: string; code: string; mobile: string; email: string; city: string };
const NO_DSA: Dsa = { name: "", code: "", mobile: "", email: "", city: "" };

function Raise({ me, onOpen, onRaised }: { me: Me; onOpen: (ref: string) => void; onRaised: () => void }) {
  const [dsa, setDsa] = useState<Dsa>(NO_DSA);
  const [f, setF] = useState({ category: "", otherText: "", subject: "", description: "" });
  const [d, setD] = useState({ customer: "", loan: "", bank: "" });
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const setDs = (k: keyof Dsa) => (e: React.ChangeEvent<HTMLInputElement>) => setDsa({ ...dsa, [k]: e.target.value });

  if (done)
    return (
      <div className="card stack dsa-pnr">
        <div className="muted">The query is raised. Its reference:</div>
        <Pnr refNo={done} note="Share it with the DSA so they can follow it too." />
        <div className="actions">
          <button className="btn primary" onClick={() => onOpen(done)}>
            Open it
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              setDone(null);
              setDsa(NO_DSA);
              setF({ category: "", otherText: "", subject: "", description: "" });
              setD({ customer: "", loan: "", bank: "" });
              setFiles([]);
            }}
          >
            Raise another
          </button>
        </div>
      </div>
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const details = [
        { label: "Customer name", value: d.customer },
        { label: "Loan account / LAN", value: d.loan },
        { label: "Bank", value: d.bank },
      ];
      const r = await call("vh.raise", { dsa, ...f, details, files: claims(files) });
      setDone(r.ref);
      onRaised();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack dsa-form" onSubmit={(e) => void submit(e)}>
      <h3>The DSA</h3>
      {me.dsas.length > 0 && (
        <label>
          A DSA you've raised for before
          <select
            value=""
            onChange={(e) => {
              const x = me.dsas.find((y) => y.code === e.target.value);
              if (x) setDsa({ name: x.name ?? "", code: x.code ?? "", mobile: x.mobile ?? "", email: x.email ?? "", city: x.city ?? "" });
            }}
          >
            <option value="">Choose to fill in…</option>
            {me.dsas.map((x) => (
              <option key={x.code} value={x.code}>
                {x.name} · {x.code}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid2">
        <label>
          Name *
          <input value={dsa.name} onChange={setDs("name")} placeholder="As per PAN card" maxLength={120} required />
        </label>
        <DsaCode value={dsa.code} onChange={setDs("code")} />
        <label>
          Mobile *
          <input value={dsa.mobile} onChange={setDs("mobile")} type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="FastPay number" required />
        </label>
        <label>
          Email *
          <input value={dsa.email} onChange={setDs("email")} type="email" placeholder="FastPay email" maxLength={180} required />
        </label>
        <label>
          City *
          <input value={dsa.city} onChange={setDs("city")} list="india-cities" placeholder="Search city" maxLength={80} required />
        </label>
      </div>
      <datalist id="india-cities">
        {INDIA_CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <h3>The query</h3>
      <label>
        What is it about? *
        <select value={f.category} onChange={set("category")} required>
          <option value="">Choose…</option>
          {me.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      {f.category && me.answerBy[f.category] && <div className="muted small">Expected answer by {fmtTime(me.answerBy[f.category])}.</div>}
      {f.category === "other" && (
        <label>
          Describe the issue *
          <input value={f.otherText} onChange={set("otherText")} required />
        </label>
      )}
      <label>
        Subject *
        <input value={f.subject} onChange={set("subject")} required />
      </label>
      <label>
        Details *
        <textarea rows={5} value={f.description} onChange={set("description")} required />
      </label>
      <div className="grid2">
        <label>
          Customer name
          <input value={d.customer} onChange={(e) => setD({ ...d, customer: e.target.value })} />
        </label>
        <label>
          Loan account / LAN
          <input value={d.loan} onChange={(e) => setD({ ...d, loan: e.target.value })} />
        </label>
        <label>
          Bank
          <input value={d.bank} onChange={(e) => setD({ ...d, bank: e.target.value })} />
        </label>
      </div>
      {me.filesEnabled && <FilePicker value={files} onChange={setFiles} disabled={busy} />}
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy}>
          {busy ? "Sending…" : "Raise query"}
        </button>
      </div>
    </form>
  );
}

function HelpLink({ me }: { me: Me }) {
  // The demo runs as a Claude artifact, so it shows the real site's address.
  const url = `${DEMO ? "https://nb360.nbloans.workers.dev" : location.origin}${me.helpPath}`;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    const cell = 8;
    const pad = 4 * cell;
    const c = canvas.current!;
    c.width = c.height = n * cell + pad * 2;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000";
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect(pad + k * cell, pad + r * cell, cell, cell);
  }, [url]);
  const download = () => {
    const a = document.createElement("a");
    a.href = canvas.current!.toDataURL("image/png");
    a.download = `DSA help link QR - ${me.name}.png`;
    a.click();
  };
  return (
    <div className="card stack">
      <div className="vh-link">
        <canvas ref={canvas} aria-label="QR code of your DSA help link" />
        <div className="stack-sm">
          <h3>Your DSA help link</h3>
          <p className="muted small">
            Share it with your DSAs, or print the QR. Queries raised through it come to you here, and to CRM at NoBroker Loans. Each DSA keeps
            a reference number to check their query.
          </p>
          <div className="mono url">{url}</div>
          <div className="actions start">
            <button
              className="btn primary"
              onClick={() =>
                void navigator.clipboard.writeText(url).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <button className="btn" onClick={download}>
              Download QR
            </button>
            <a className="btn ghost" href={me.helpPath} target="_blank" rel="noopener">
              Open the form
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {DEMO ? (
      withDemoBar(DEV_VH ? <Root /> : <div className="centered">Choose a VH in the demo bar above.</div>)
    ) : DEV_VH ? (
      <Root />
    ) : (
      <ClerkProvider publishableKey={import.meta.env.VITE_VH_CLERK_PUBLISHABLE_KEY as string} afterSignOutUrl="/vh360">
        <Root />
      </ClerkProvider>
    )}
  </React.StrictMode>,
);
