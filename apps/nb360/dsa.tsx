import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import "../../src/shared/styles.css";
import "./dsa.css";
import { installInspectDeterrent } from "../../src/shared/deterrent";
import { Pill, fmtTime } from "../../src/shared/ui";
import type { dsaHandlers } from "../../worker/api";

/**
 * The public DSA help desk (/dsa): no sign-in. A DSA raises a query to NoBroker Loans (CRM answers it)
 * and keeps the reference, like a flight PNR, to check the status, reply and close it later.
 */
installInspectDeterrent();

type H = typeof dsaHandlers;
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

// The reference lives in the address after #, so it is never sent to the server in a page request.
const refFromHash = () => decodeURIComponent(location.hash.replace(/^#/, "")).toUpperCase();

function App() {
  const [ref, setRef] = useState(refFromHash());
  const [tab, setTab] = useState<"raise" | "check">(ref ? "check" : "raise");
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
        <div className="muted small">DSA help desk</div>
      </header>

      <section className="dsa-hero">
        <h1>Questions about a case or a payout?</h1>
        <p className="muted">
          Raise a query and keep the reference number, like a flight PNR. Use it here any time to see the answer, reply, or close the
          query once it's resolved.
        </p>
      </section>

      <nav className="tabs dsa-tabs">
        <button className={tab === "raise" ? "tab on" : "tab"} onClick={() => setTab("raise")}>
          Raise a query
        </button>
        <button className={tab === "check" ? "tab on" : "tab"} onClick={() => setTab("check")}>
          Check a query
        </button>
      </nav>

      {tab === "raise" &&
        (justRaised ? (
          <Raised refNo={justRaised} onOpen={() => open(justRaised)} onAnother={() => setJustRaised(null)} />
        ) : (
          <RaiseForm
            onRaised={(r) => {
              remember(r);
              setJustRaised(r);
            }}
          />
        ))}
      {tab === "check" && <Check refNo={ref} onOpen={open} />}

      <footer className="dsa-foot muted small">NoBroker Loans · We aim to answer within 2 days.</footer>
    </div>
  );
}

// ---------- Raise ----------

function RaiseForm({ onRaised }: { onRaised: (ref: string) => void }) {
  const [opts, setOpts] = useState<Res<"dsa.options"> | null>(null);
  const [f, setF] = useState({ name: "", firm: "", mobile: "", email: "", code: "", category: "", otherText: "", subject: "", description: "" });
  const [d, setD] = useState({ customer: "", loan: "", bank: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call("dsa.options").then(setOpts, (e) => setErr((e as Error).message));
  }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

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
      const r = await call("dsa.create", { ...f, details });
      onRaised(r.ref);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack dsa-form" onSubmit={(e) => void submit(e)}>
      <h3>About you</h3>
      <div className="grid2">
        <label>
          Your name *
          <input value={f.name} onChange={set("name")} autoComplete="name" required />
        </label>
        <label>
          Mobile number *
          <input value={f.mobile} onChange={set("mobile")} inputMode="tel" autoComplete="tel" placeholder="98xxxxxxxx" required />
        </label>
        <label>
          Firm or company
          <input value={f.firm} onChange={set("firm")} autoComplete="organization" />
        </label>
        <label>
          Email
          <input value={f.email} onChange={set("email")} type="email" autoComplete="email" />
        </label>
        <label>
          DSA code (if you have one)
          <input value={f.code} onChange={set("code")} />
        </label>
      </div>

      <h3>Your query</h3>
      <label>
        What is it about? *
        <select value={f.category} onChange={set("category")} required>
          <option value="">Choose…</option>
          {opts?.categories.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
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
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy}>
          {busy ? "Sending…" : "Raise query"}
        </button>
      </div>
    </form>
  );
}

function Raised({ refNo, onOpen, onAnother }: { refNo: string; onOpen: () => void; onAnother: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="card stack dsa-pnr">
      <div className="muted">Your query is raised. Your reference number:</div>
      <div className="pnr mono">{refNo}</div>
      <div className="muted small">
        Save it: take a screenshot or copy it somewhere safe. Anyone with this number can see the query, so share it only with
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

// ---------- Check ----------

function Check({ refNo, onOpen }: { refNo: string; onOpen: (ref: string) => void }) {
  const [input, setInput] = useState(refNo);
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(savedRefs());

  useEffect(() => {
    setInput(refNo);
    setView(null);
    setErr("");
    if (!refNo) return;
    setLoading(true);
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
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="DSAT000123-AB7KQM" className="mono" autoCapitalize="characters" />
            <button className="btn primary">Check</button>
          </div>
        </label>
        {saved.length > 0 && !view && (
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
      {view && <Status view={view} onChange={setView} />}
    </div>
  );
}

function Status({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const [reply, setReply] = useState("");
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const open = view.status === "open";

  const send = async () => {
    setBusy(true);
    setErr("");
    try {
      onChange(await call("dsa.reply", { ref: view.ref, body: reply }));
      setReply("");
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
          {open && view.waitingOn === "nobroker" && <Pill tone="wait">With NoBroker Loans</Pill>}
          {open && view.waitingOn === "you" && <Pill tone="bad">Waiting on your reply</Pill>}
        </div>
      </div>
      {open && view.waitingOn === "nobroker" && (
        <div className="muted small">We aim to answer by {fmtTime(view.answerBy)}.</div>
      )}

      <div className="thread">
        <div className="msg raiser">
          <div className="small muted">You</div>
          <div className="pre">{view.description}</div>
          {view.details.length > 0 && (
            <div className="small muted">{view.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</div>
          )}
        </div>
        {view.messages.map((m, i) => (
          <div key={i} className={`msg ${m.from === "you" ? "raiser" : "handler"}`}>
            <div className="small muted">
              {m.from === "you" ? "You" : "NoBroker Loans"} · {fmtTime(m.at)}
            </div>
            <div className="pre">{m.body}</div>
          </div>
        ))}
      </div>

      {err && <div className="alert">{err}</div>}
      {open && !closing && (
        <div className="stack-sm">
          <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to NoBroker Loans" />
          <div className="actions start">
            <button className="btn primary" disabled={busy || !reply.trim()} onClick={() => void send()}>
              Send reply
            </button>
            <button className="btn" onClick={() => setClosing(true)}>
              My query is resolved
            </button>
          </div>
        </div>
      )}
      {open && closing && <CloseForm refNo={view.ref} onDone={onChange} onCancel={() => setClosing(false)} />}
      {!open && view.rating && (
        <div className="muted small">
          You closed this on {fmtTime(view.closedAt!)} and rated speed {view.rating.tat}/5 and quality {view.rating.quality}/5.
        </div>
      )}
    </div>
  );
}

function Rating({ label, value, onChange }: { label: string; value: number | null; onChange: (n: number) => void }) {
  return (
    <div className="stack-sm">
      <div className="small">{label}</div>
      <div className="rating" role="radiogroup" aria-label={label}>
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} className={value === n ? "on" : ""} onClick={() => onChange(n)}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

function CloseForm({ refNo, onDone, onCancel }: { refNo: string; onDone: (v: View) => void; onCancel: () => void }) {
  const [tat, setTat] = useState<number | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack dsa-close">
      <h3>Close and rate (0 = poor, 5 = excellent)</h3>
      <Rating label="How quickly did we answer?" value={tat} onChange={setTat} />
      <Rating label="How good was the answer?" value={quality} onChange={setQuality} />
      <label>
        Anything to add? (optional)
        <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={busy || tat === null || quality === null}
          onClick={() => {
            setBusy(true);
            setErr("");
            call("dsa.close", { ref: refNo, tat: tat!, quality: quality!, comment })
              .then(onDone)
              .catch((e) => setErr((e as Error).message))
              .finally(() => setBusy(false));
          }}
        >
          Close query
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
