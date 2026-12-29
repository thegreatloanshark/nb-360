import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import "../../src/shared/styles.css";
import "./dsa.css";
import { installInspectDeterrent } from "../../src/shared/deterrent";
import { Pill, fmtTime } from "../../src/shared/ui";
import { FileList, FilePicker, type Uploaded } from "../../src/shared/files";
import { INDIA_CITIES } from "../../src/shared/indiaCities";
import { CloseForm, ReopenForm, DsaCode } from "./dsaParts";
import { DEMO, demoSlug, withDemoBar } from "../../src/shared/demo";
import { Catalog, type CatalogData } from "../../src/shared/Catalog";
import type { dsaHandlers } from "../../worker/dsa";
import type { dsaBrandingHandlers } from "../../worker/branding";
import { BrandingForm, BrandingStatus, type BrandingOptions, type BrandingView } from "../../src/shared/branding";

/**
 * The DSA help desk, part of VH360: no sign-in. A DSA opens their VH's help link (/h/<code>), raises a query
 * to NoBroker Loans (CRM answers it) and keeps the reference, like a flight PNR, to check the status, reply
 * and close it later, on the link or at /dsa. Their VH follows the same query in VH360.
 */
installInspectDeterrent();

type H = typeof dsaHandlers & typeof dsaBrandingHandlers;
type Res<N extends keyof H> = Awaited<ReturnType<H[N]>>;
type View = Res<"dsa.status">;

async function call<N extends keyof H>(name: N, args: Parameters<H[N]>[1] | Record<string, never> = {}): Promise<Res<N>> {
  const r = await fetch(`/dsa-api/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args) });
  const body = (await r.json().catch(() => ({}))) as { data?: Res<N>; error?: string };
  if (!r.ok || body.error) throw new Error(body.error ?? "Something went wrong. Try again.");
  return body.data as Res<N>;
}

// References this browser has raised or opened, so a DSA can come back without retyping.
const SAVED = "nb360.dsa.refs";
const savedRefs = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? "[]");
  } catch {
    return [];
  }
};
const remember = (ref: string) => localStorage.setItem(SAVED, JSON.stringify([ref, ...savedRefs().filter((r) => r !== ref)].slice(0, 10)));
const forget = (ref: string) => localStorage.setItem(SAVED, JSON.stringify(savedRefs().filter((r) => r !== ref)));

// The DSA's own details, so a returning DSA doesn't type them again.
const ME = "nb360.dsa.me";
type Me = { name: string; code: string; mobile: string; email: string; city: string };
const savedMe = (): Me => {
  try {
    return { name: "", code: "", mobile: "", email: "", city: "", ...JSON.parse(localStorage.getItem(ME) ?? "{}") };
  } catch {
    return { name: "", code: "", mobile: "", email: "", city: "" };
  }
};

// The reference lives in the address after #, so it is never sent to the server in a page request.
const refFromHash = () => decodeURIComponent(location.hash.replace(/^#/, "")).toUpperCase();
// A VH's help link is /h/<code>; /dsa is the status page alone.
const slug = DEMO ? demoSlug() : (/^\/h\/([a-z0-9]+)/i.exec(location.pathname)?.[1]?.toLowerCase() ?? "");

function App() {
  const [ref, setRef] = useState(refFromHash());
  const [tab, setTab] = useState<"raise" | "creative" | "banks" | "check">(ref || !slug ? "check" : "raise");
  const [opts, setOpts] = useState<Res<"dsa.options"> | null>(null);
  const [optsErr, setOptsErr] = useState("");
  useEffect(() => {
    call("dsa.options", slug ? { slug } : {}).then(setOpts, (e) => setOptsErr((e as Error).message));
  }, []);
  const [justRaised, setJustRaised] = useState<string | null>(null);

  useEffect(() => {
    const on = () => {
      const r = refFromHash();
      setRef(r);
      if (r) setTab("check");
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const open = (r: string) => {
    location.hash = r;
    setRef(r);
    setTab("check");
  };

  return (
    <div className="dsa">
      <header className="dsa-top">
        <div className="brand">
          NoBroker <span>Loans</span>
        </div>
        <div className="muted small">VH360 · DSA help desk</div>
      </header>

      <section className="dsa-hero">
        <h1>{opts?.vh ? `${opts.vh.name}'s DSA help desk` : "Questions about a case or a payout?"}</h1>
        <p className="muted">
          {slug
            ? "Raise a query, or ask for a creative, and keep the reference number, like a flight PNR. Use it any time to see where it is, reply, or close it. Your VH can follow it too."
            : "Check a query or creative request with its reference number: see where it is, reply, or close it. To raise something new, open your VH's help link."}
        </p>
      </section>
      {slug && optsErr && <div className="alert">{optsErr}</div>}

      {slug && !optsErr && (
        <nav className="tabs dsa-tabs">
          <button className={tab === "raise" ? "tab on" : "tab"} onClick={() => setTab("raise")}>
            Raise a query
          </button>
          <button className={tab === "creative" ? "tab on" : "tab"} onClick={() => setTab("creative")}>
            Request a creative
          </button>
          <button className={tab === "banks" ? "tab on" : "tab"} onClick={() => setTab("banks")}>
            Banks &amp; payouts
          </button>
          <button className={tab === "check" ? "tab on" : "tab"} onClick={() => setTab("check")}>
            Check a reference
          </button>
        </nav>
      )}

      {tab === "raise" && slug && !optsErr && opts &&
        (justRaised ? (
          <Raised refNo={justRaised} onOpen={() => open(justRaised)} onAnother={() => setJustRaised(null)} />
        ) : (
          <RaiseForm
            opts={opts}
            onRaised={(r) => {
              remember(r);
              setJustRaised(r);
            }}
          />
        ))}
      {tab === "creative" && slug && !optsErr &&
        (justRaised ? (
          <Raised refNo={justRaised} what="creative request" onOpen={() => open(justRaised)} onAnother={() => setJustRaised(null)} />
        ) : (
          <CreativeForm
            onRaised={(r) => {
              remember(r);
              setJustRaised(r);
            }}
          />
        ))}
      {tab === "banks" && slug && !optsErr && <Banks />}
      {tab === "check" && <Check refNo={ref} onOpen={open} filesEnabled={!!opts?.filesEnabled} />}

      <footer className="dsa-foot muted small">NoBroker Loans · VH360</footer>
    </div>
  );
}

// ---------- Banks & payouts ----------

function Banks() {
  const [cat, setCat] = useState<CatalogData | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    call("dsa.catalog", { slug }).then(setCat, (e) => setErr((e as Error).message));
  }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!cat) return <p className="muted">Loading…</p>;
  return <Catalog data={cat} intro="Payout conditions for every bank and product NoBroker Loans works with. For anything not here, raise a query." />;
}

// ---------- Raise ----------

function RaiseForm({ opts, onRaised }: { opts: Res<"dsa.options">; onRaised: (ref: string) => void }) {
  const [me, setMe] = useState<Me>(savedMe());
  const [f, setF] = useState({ category: "", otherText: "", subject: "", description: "" });
  const [d, setD] = useState({ customer: "", loan: "", bank: "" });
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  const setM = (k: keyof Me) => (e: React.ChangeEvent<HTMLInputElement>) => setMe({ ...me, [k]: e.target.value });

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
      const r = await call("dsa.create", { slug, ...me, ...f, details, files: files.map((x) => ({ id: x.id, claim: x.claim })) });
      localStorage.setItem(ME, JSON.stringify(me));
      onRaised(r.ref);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack dsa-form" onSubmit={(e) => void submit(e)}>
      <h3>Your details</h3>
      <div className="grid2">
        <label>
          Your name *
          <input value={me.name} onChange={setM("name")} autoComplete="name" placeholder="As per PAN card" maxLength={120} required />
        </label>
        <DsaCode value={me.code} onChange={setM("code")} />
        <label>
          Your mobile *
          <input value={me.mobile} onChange={setM("mobile")} type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="FastPay number" required />
        </label>
        <label>
          Your email *
          <input value={me.email} onChange={setM("email")} type="email" autoComplete="email" placeholder="FastPay email" maxLength={180} required />
        </label>
        <label>
          Your city *
          <input value={me.city} onChange={setM("city")} list="india-cities" autoComplete="address-level2" placeholder="Search city" maxLength={80} required />
        </label>
      </div>
      <datalist id="india-cities">
        {INDIA_CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <h3>Your query</h3>
      <label>
        What is it about? *
        <select value={f.category} onChange={set("category")} required>
          <option value="">Choose…</option>
          {opts.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      {f.category && opts.answerBy[f.category] && <div className="muted small">Expected answer by {fmtTime(opts.answerBy[f.category])}.</div>}
      {f.category === "other" && (
        <label>
          Describe the issue *
          <input value={f.otherText} onChange={set("otherText")} required />
        </label>
      )}
      <label>
        Subject *
        <input value={f.subject} onChange={set("subject")} placeholder="Payout for March cases not received" required />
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
      {opts.filesEnabled && <FilePicker value={files} onChange={setFiles} disabled={busy} />}
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy}>
          {busy ? "Sending…" : "Raise query"}
        </button>
      </div>
    </form>
  );
}

function Raised({ refNo, what = "query", onOpen, onAnother }: { refNo: string; what?: string; onOpen: () => void; onAnother: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="card stack dsa-pnr">
      <div className="muted">Your {what} is raised. Your reference number:</div>
      <div className="pnr mono">{refNo}</div>
      <div className="muted small">
        Save it: take a screenshot or copy it somewhere safe. Anyone with this number can see it, so share it only with
        people you trust. This browser also remembers it.
      </div>
      <div className="actions start">
        <button
          className="btn primary"
          onClick={() =>
            void navigator.clipboard.writeText(refNo).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy reference"}
        </button>
        <button className="btn" onClick={onOpen}>
          See its status
        </button>
        <button className="btn ghost" onClick={onAnother}>
          Raise another
        </button>
      </div>
    </div>
  );
}

// ---------- Request a creative ----------

function CreativeForm({ onRaised }: { onRaised: (ref: string) => void }) {
  const [opts, setOpts] = useState<BrandingOptions | null>(null);
  const [err, setErr] = useState("");
  const [me, setMe] = useState<Me>(savedMe());
  const setM = (k: keyof Me) => (e: React.ChangeEvent<HTMLInputElement>) => setMe({ ...me, [k]: e.target.value });
  useEffect(() => {
    call("dsa.brandingOptions", { slug }).then(setOpts, (e) => setErr((e as Error).message));
  }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!opts) return <div className="muted">Loading…</div>;
  return (
    <div className="dsa-form">
      <p className="muted">Ask NoBroker Loans' Branding team for a poster, standee, video or other creative for your work. Your VH checks it first, then sends it on to Branding.</p>
      <BrandingForm
        options={opts}
        submitLabel="Send request"
        onSubmit={async (f) => {
          const r = await call("dsa.brandingCreate", { slug, ...me, ...f });
          localStorage.setItem(ME, JSON.stringify(me));
          onRaised(r.ref);
        }}
      >
        <h3>Your details</h3>
        <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <label>
            Your name *
            <input value={me.name} onChange={setM("name")} autoComplete="name" placeholder="As per PAN card" maxLength={120} required />
          </label>
          <DsaCode value={me.code} onChange={setM("code")} />
          <label>
            Your mobile *
            <input value={me.mobile} onChange={setM("mobile")} type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="FastPay number" required />
          </label>
          <label>
            Your email *
            <input value={me.email} onChange={setM("email")} type="email" autoComplete="email" placeholder="FastPay email" maxLength={180} required />
          </label>
          <label>
            Your city *
            <input value={me.city} onChange={setM("city")} list="india-cities-c" autoComplete="address-level2" placeholder="Search city" maxLength={80} required />
          </label>
        </div>
        <datalist id="india-cities-c">
          {INDIA_CITIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <h3>What you need</h3>
      </BrandingForm>
    </div>
  );
}

// ---------- Check ----------

function Check({ refNo, onOpen, filesEnabled }: { refNo: string; onOpen: (ref: string) => void; filesEnabled: boolean }) {
  const [input, setInput] = useState(refNo);
  const [view, setView] = useState<View | null>(null);
  const [creative, setCreative] = useState<BrandingView | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(savedRefs());

  useEffect(() => {
    setInput(refNo);
    setView(null);
    setCreative(null);
    setErr("");
    if (!refNo) return;
    setLoading(true);
    if (refNo.startsWith("DSAC")) {
      call("dsa.brandingStatus", { ref: refNo })
        .then((v) => {
          setCreative(v);
          remember(v.ref!);
          setSaved(savedRefs());
        })
        .catch((e) => setErr((e as Error).message))
        .finally(() => setLoading(false));
      return;
    }
    call("dsa.status", { ref: refNo })
      .then((v) => {
        setView(v);
        remember(v.ref);
        setSaved(savedRefs());
      })
      .catch((e) => setErr((e as Error).message))
      .finally(() => setLoading(false));
  }, [refNo]);

  return (
    <div className="stack">
      <form
        className="card dsa-lookup"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim()) onOpen(input.trim().toUpperCase());
        }}
      >
        <label>
          Reference number
          <div className="lookup-row">
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="DSAT000123-AB7KQM or DSAC000123-AB7KQM" className="mono" autoCapitalize="characters" />
            <button className="btn primary">Check</button>
          </div>
        </label>
        {DEMO && !view && (
          <div className="saved">
            <span className="muted small">Demo references to try:</span>
            {["DSAT000002-HT8WNA", "DSAT000003-ZB3RXE", "DSAT000005-KR6PLD"].map((r) => (
              <button key={r} type="button" className="linkish mono" onClick={() => onOpen(r)}>
                {r}
              </button>
            ))}
          </div>
        )}
        {saved.length > 0 && !view && !creative && (
          <div className="saved">
            <span className="muted small">On this device:</span>
            {saved.map((r) => (
              <span key={r} className="saved-ref">
                <button type="button" className="linkish mono" onClick={() => onOpen(r)}>
                  {r}
                </button>
                <button
                  type="button"
                  className="linkish muted"
                  aria-label={`Forget ${r} on this device`}
                  onClick={() => {
                    forget(r);
                    setSaved(savedRefs());
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </form>
      {loading && <div className="muted">Loading…</div>}
      {err && <div className="alert">{err}</div>}
      {view && <Status view={view} onChange={setView} filesEnabled={filesEnabled} />}
      {creative && (
        <BrandingStatus
          r={creative}
          acts={{
            accept: async (x) => setCreative(await call("dsa.brandingAccept", { ref: creative.ref!, ...x })),
            changes: async (x) => setCreative(await call("dsa.brandingChanges", { ref: creative.ref!, ...x })),
            revise: async (x) => setCreative(await call("dsa.brandingRevise", { ref: creative.ref!, ...x })),
          }}
        />
      )}
    </div>
  );
}

const FROM: Record<View["messages"][number]["from"], string> = { you: "You", vh: "Your VH", nobroker: "NoBroker Loans", dsa: "DSA" };

function Status({ view, onChange, filesEnabled }: { view: View; onChange: (v: View) => void; filesEnabled: boolean }) {
  const [reply, setReply] = useState("");
  const [files, setFiles] = useState<Uploaded[]>([]);
  const refHeaders = async () => ({ "x-ref": view.ref });
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const open = view.status !== "closed";
  const [reopening, setReopening] = useState(false);

  const send = async () => {
    setBusy(true);
    setErr("");
    try {
      onChange(await call("dsa.reply", { ref: view.ref, body: reply, files: files.map((x) => ({ id: x.id, claim: x.claim })) }));
      setReply("");
      setFiles([]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <div className="card-head">
        <div>
          <div className="mono small muted">{view.ref}</div>
          <h2 className="dsa-subject">{view.subject}</h2>
          <div className="muted small">
            {view.category} · Raised {fmtTime(view.raisedAt)}
          </div>
        </div>
        <div className="pills">
          {!open && <Pill tone="ok">Closed</Pill>}
          {view.status === "resolved" && <Pill tone="bad">Answered: is it resolved?</Pill>}
          {view.status === "open" && view.waitingOn === "nobroker" && <Pill tone="wait">{view.kind === "ask" ? "Answered, with NoBroker Loans" : "Being checked"}</Pill>}
          {view.status === "open" && view.waitingOn === "you" && <Pill tone="bad">{view.kind === "ask" ? "NoBroker Loans needs your answer" : "Waiting on your reply"}</Pill>}
        </div>
      </div>
      {view.incident && view.status !== "closed" && (
        <div className="note small" role="status">
          This is affected by a known {view.incident.bank ? "bank " : ""}issue: {view.incident.affects}. NoBroker Loans is on it, and your query will be answered
          when it's fixed.
          {view.incident.workaround && <div>Meanwhile: {view.incident.workaround}</div>}
        </div>
      )}
      {view.status === "resolved" && (
        <div className="muted small">NoBroker Loans says this is resolved. If it is, close and rate it; if not, reply and say what is still wrong.</div>
      )}
      {view.status === "open" && view.waitingOn === "nobroker" && view.kind === "query" && (
        <div className="muted small">We aim to answer by {fmtTime(view.answerBy)}.</div>
      )}
      {open && view.waitingOn === "you" && view.kind === "ask" && (
        <div className="muted small">Please answer by {fmtTime(view.answerBy)}. Your VH can answer for you too.</div>
      )}

      <div className="thread">
        <div className={`msg ${view.raisedBy === "nobroker" ? "handler" : "raiser"}`}>
          <div className="small muted">
            {FROM[view.raisedBy]} · {fmtTime(view.raisedAt)}
          </div>
          <div className="pre">{view.description}</div>
          {view.details.length > 0 && (
            <div className="small muted">{view.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</div>
          )}
          <FileList files={view.files} headers={refHeaders} />
        </div>
        {view.messages.map((m, i) => (
          <div key={i} className={`msg ${m.from === "nobroker" ? "handler" : "raiser"}`}>
            <div className="small muted">
              {FROM[m.from]} · {fmtTime(m.at)}
            </div>
            <div className="pre">{m.body}</div>
            <FileList files={m.files} headers={refHeaders} />
          </div>
        ))}
      </div>

      {err && <div className="alert">{err}</div>}
      {open && !closing && (
        <div className="stack-sm">
          <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to NoBroker Loans" />
          {filesEnabled && <FilePicker value={files} onChange={setFiles} disabled={busy} />}
          <div className="actions start">
            <button className="btn primary" disabled={busy || (!reply.trim() && !files.length)} onClick={() => void send()}>
              Send reply
            </button>
            {view.canClose && (
              <button className="btn" onClick={() => setClosing(true)}>
                My query is resolved
              </button>
            )}
          </div>
        </div>
      )}
      {open && closing && (
        <CloseForm onSubmit={async (r) => onChange(await call("dsa.close", { ref: view.ref, ...r }))} onCancel={() => setClosing(false)} />
      )}
      {!open && view.rating && (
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
        <ReopenForm onSubmit={async (reason) => (onChange(await call("dsa.reopen", { ref: view.ref, reason })), setReopening(false))} onCancel={() => setReopening(false)} />
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{withDemoBar(<App />)}</React.StrictMode>,
);
