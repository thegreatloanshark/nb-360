/**
 * Branding requests on screen, shared by NB 360, VH360 and the DSA help page: the request form (CreateVE's own,
 * without the deadline), a request's status with its timeline, and what the requester does once it's delivered.
 * Each app passes in its own calls; the server decides who may do what.
 */
import React, { useState } from "react";
import type { BrandingOptions, BrandingSummary, BrandingView } from "../../worker/branding";
import { Pill, fmtTime } from "./ui";

export type { BrandingOptions, BrandingSummary, BrandingView };
type Fields = { title: string; type: string; style: string; brief: string; purpose: string; audience: string; files: string; bank: string };
/** What a form can start with: from a lender in the catalog ("Request a creative"). */
export type BrandingPrefill = Partial<Pick<Fields, "title" | "brief" | "bank" | "purpose">>;

/** A form's starting words for a creative about one product in the catalog. */
export function prefillFromCatalog(bank: string, p: { product: string; variant: string; payout: string; cities: string; summary: string }): BrandingPrefill {
  const product = p.variant ? `${p.product} · ${p.variant}` : p.product;
  return {
    bank,
    title: `${bank}: ${product}`.slice(0, 120),
    brief: [
      `Lender: ${bank}`,
      `Product: ${product}`,
      p.payout && `Payout: ${p.payout}`,
      p.cities && `Cities: ${p.cities}`,
      p.summary && `Key condition: ${p.summary}`,
      "",
      "What it should say: ",
    ]
      .filter((x): x is string => typeof x === "string")
      .join("\n"),
  };
}

const linesOf = (s: string) => s.split(/\s+/).map((x) => x.trim()).filter(Boolean);
const errOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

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

/** The request form. `children` go above it (a DSA's own details). */
export function BrandingForm({
  options,
  onSubmit,
  children,
  submitLabel = "Send to Branding",
  prefill,
}: {
  options: BrandingOptions;
  onSubmit: (f: { title: string; type: string; style: string; brief: string; purpose: string; audience: string; files: string[]; bank: string }) => Promise<unknown>;
  children?: React.ReactNode;
  submitLabel?: string;
  prefill?: BrandingPrefill;
}) {
  const [f, setF] = useState<Fields>({
    title: "", type: "", style: "", brief: "", purpose: "", audience: options.audiences.length === 1 ? options.audiences[0].code : "", files: "", bank: "", ...prefill,
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const type = options.types.find((t) => t.code === f.type);
  const files = linesOf(f.files);
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setErr("");
        onSubmit({ ...f, style: type?.takesStyle ? f.style : "", files })
          .catch((x) => setErr(errOf(x)))
          .finally(() => setBusy(false));
      }}
    >
      {children}
      <label>
        Title *
        <input value={f.title} onChange={set("title")} maxLength={options.limits.title} placeholder="e.g. Diwali offer poster for HDFC home loans" required />
      </label>
      <div className="grid2">
        <label>
          What do you need? *
          <select value={f.type} onChange={set("type")} required>
            <option value="">Choose…</option>
            {options.types.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {type?.takesStyle && (
          <label>
            Style *
            <select value={f.style} onChange={set("style")} required>
              <option value="">Choose…</option>
              {options.styles.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {options.audiences.length > 1 && (
          <label>
            Who will see it? *
            <select value={f.audience} onChange={set("audience")} required>
              <option value="">Choose…</option>
              {options.audiences.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {options.banks.length > 0 && (
        <label>
          Lender<span className="muted small"> (optional) If it's about one bank or NBFC, pick it: when the NB Catalog changes its payout or conditions, Branding is told to check this creative.</span>
          <input list="br-banks" value={f.bank} onChange={set("bank")} placeholder="e.g. Axis Bank DSA" maxLength={200} />
          <datalist id="br-banks">
            {options.banks.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
      )}
      <label>
        Brief *<span className="muted small"> What should it say and show? Include the offer, bank, numbers and any wording that must be exact.</span>
        <textarea rows={6} value={f.brief} onChange={set("brief")} maxLength={options.limits.brief} required />
      </label>
      <label>
        What is it for? *<span className="muted small"> Where it will be used: WhatsApp, an event, a banner, a deck for a bank meeting.</span>
        <textarea rows={2} value={f.purpose} onChange={set("purpose")} maxLength={options.limits.purpose} required />
      </label>
      <label>
        Reference files<span className="muted small"> (optional) Google Drive links, one per line, up to {options.limits.files}. Share each file with nobroker.in so Branding can open it.</span>
        <textarea rows={3} className="mono" value={f.files} onChange={set("files")} placeholder="https://drive.google.com/file/d/…" />
      </label>
      {files.length > options.limits.files && <div className="alert">That's {files.length} links; keep it to {options.limits.files}.</div>}
      <p className="muted small">Branding sets the deadline once they've seen the request. You'll see it here.</p>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy}>
          {busy ? "Sending…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

const STEPS = [
  ["raised", "Received"],
  ["accepted", "Accepted"],
  ["in_progress", "In progress"],
  ["delivered", "Delivered"],
] as const;
const ORDER: Record<string, number> = { vh_review: -1, sending: -1, raised: 0, in_review: 0, accepted: 1, todo: 1, in_progress: 2, done: 2, shared: 3, delivered: 3 };

export function stageTone(r: { status: string; next: string | null }): "ok" | "wait" | "bad" | "plain" {
  if (r.status === "accepted") return "ok";
  if (r.status === "declined" || r.status === "closed") return "plain";
  return r.next ? "bad" : "wait";
}

/** A list of requests. */
export function BrandingRows({ rows, onOpen, showRaiser, vhSide }: { rows: BrandingSummary[]; onOpen: (id: string) => void; showRaiser?: boolean; vhSide?: boolean }) {
  // Someone following others' requests sees "with the requester"; a requester sees "your turn".
  const review = showRaiser ? "Delivered: with the requester" : "Delivered: your turn";
  if (!rows.length) return <p className="muted">No requests here.</p>;
  return (
    <table className="br-table">
      <thead>
        <tr>
          <th>Request</th>
          {showRaiser && <th>Raised by</th>}
          <th>Stage</th>
          <th>Deadline</th>
          <th>Updated</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="click" onClick={() => onOpen(r.id)}>
            <td>
              <div className="mono small muted">{r.no}</div>
              <button type="button" className="linkish" onClick={(e) => (e.stopPropagation(), onOpen(r.id))}>
                {r.title}
              </button>
              <div className="muted small">
                {r.typeLabel}
                {r.bank ? ` · ${r.bank}` : ""}
              </div>
            </td>
            {showRaiser && (
              <td>
                {r.raisedKind === "dsa" ? `${r.dsa} (DSA)` : r.raiser}
                {r.raisedKind === "vh" && <span className="muted"> (VH)</span>}
              </td>
            )}
            <td>
              <Pill tone={stageTone(r)}>
                {r.next === "vh_review"
                  ? vhSide
                    ? "Waiting for you to send on"
                    : "With the VH"
                  : r.next === "review"
                    ? review
                    : r.next === "revise"
                      ? "Brief needs changes"
                      : r.next === "waiting_brand_lead"
                        ? "With the Brand lead"
                        : r.stageLabel}
              </Pill>
            </td>
            <td className="small">{r.deadline ? fmtTime(r.deadline) : <span className="muted">Not set yet</span>}</td>
            <td className="small muted">{fmtTime(r.updatedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Acts = {
  accept: (r: { speed: number; quality: number; comment: string }) => Promise<unknown>;
  changes: (r: { brief: string; files: string[] }) => Promise<unknown>;
  revise: (r: { brief: string; files: string[] }) => Promise<unknown>;
};

/** One request: where it is, what was asked, what was delivered, and what the requester does next. */
export function BrandingStatus({
  r,
  acts,
  notMine,
  lead,
  onRetry,
  vhDecide,
}: {
  r: BrandingView;
  /** The VH's decision on their DSA's request: send it on to Branding, or decline it. */
  vhDecide?: { sendOn: (note: string) => Promise<unknown>; decline: (note: string) => Promise<unknown> };
  /** The requester's own actions. Missing: the viewer only follows it. */
  acts?: Acts;
  /** Shown instead of the actions when the viewer follows someone else's request. */
  notMine?: string;
  /** The Brand lead's decision on a third round. */
  lead?: (allow: boolean, note: string) => Promise<unknown>;
  onRetry?: () => Promise<unknown>;
}) {
  const at = ORDER[r.stage] ?? 0;
  const open = r.status === "open";
  return (
    <div className="stack">
      <div className="card stack-sm">
        <div className="card-head">
          <div>
            <div className="mono small muted">{r.no}</div>
            <h2 style={{ margin: 0 }}>{r.title}</h2>
            <div className="muted small">
              {r.typeLabel}
              {r.styleLabel ? `, ${r.styleLabel}` : ""} · for {r.audienceLabel} · raised {fmtTime(r.createdAt)}
              {r.raisedKind === "dsa" && r.dsa ? ` by ${r.dsa.name} (DSA ${r.dsa.code}, ${r.dsa.city})` : r.raisedKind === "vh" ? ` by ${r.raiser} (VH)` : ` by ${r.raiser}${r.raiserTeam ? `, ${r.raiserTeam}` : ""}`}
              {r.bank ? ` · about ${r.bank}` : ""}
            </div>
          </div>
          <Pill tone={stageTone(r)}>{r.stageLabel}</Pill>
        </div>
        {open && r.stage === "vh_review" && !vhDecide && (
          <div className="note">{r.vh ? `Waiting for ${r.vh} (your VH)` : "Waiting for the VH"} to send it on to Branding. You'll see each step here.</div>
        )}
        {open && r.stage !== "declined" && r.stage !== "vh_review" && (
          <div className="br-steps" aria-label="Progress">
            {STEPS.map(([code, label], i) => (
              <span key={code} className={at > i ? "done" : at === i ? "now" : ""}>
                {label}
              </span>
            ))}
          </div>
        )}
        <div className="small">
          Deadline: {r.deadline ? <strong>{fmtTime(r.deadline)}</strong> : <span className="muted">Branding sets it once they've seen the request.</span>}
        </div>
        {r.rounds > 0 && <div className="small muted">Rounds of changes so far: {r.rounds}.</div>}
        {r.sending && (
          <div className="note">
            Waiting to reach Branding{r.sending.attempts ? `: tried ${r.sending.attempts} time${r.sending.attempts === 1 ? "" : "s"}` : ""}. NB 360 keeps trying every hour.
            {r.sending.error && <div className="small">Last try: {r.sending.error}</div>}
            {onRetry && <RetryButton onRetry={onRetry} />}
          </div>
        )}
        {r.status === "declined" && (
          <div className="alert">
            {r.declinedBy === "vh" ? "The VH didn't send this on to Branding" : "Branding declined this request"}
            {r.declineReason ? `: ${r.declineReason}` : "."}
          </div>
        )}
        {r.status === "closed" && <div className="note">Closed by the Brand lead{r.closeNote ? `: ${r.closeNote}` : "."}</div>}
        {r.rating && (
          <div className="alert ok">
            Accepted. Speed {r.rating.speed}/5, quality {r.rating.quality}/5{r.rating.comment ? `. "${r.rating.comment}"` : "."}
          </div>
        )}
      </div>

      {r.delivered.length > 0 && (
        <div className="card stack-sm">
          <h3>Delivered{r.deliveredAt ? ` ${fmtTime(r.deliveredAt)}` : ""}</h3>
          <div className="br-links">
            {r.delivered.map((d) => (
              <a key={`${d.version}-${d.driveLink}`} href={d.driveLink} target="_blank" rel="noreferrer noopener">
                Version {d.version}: open in Google Drive
              </a>
            ))}
          </div>
        </div>
      )}

      {open && r.next === "vh_review" && vhDecide && <VhDecide decide={vhDecide} />}
      {open && r.next && r.next !== "vh_review" && (acts || lead) && <NextStep r={r} acts={acts} lead={lead} />}
      {open && r.next && r.next !== "vh_review" && !acts && notMine && <p className="muted">{notMine}</p>}

      <div className="card stack-sm">
        <h3>The brief</h3>
        <p className="pre">{r.brief}</p>
        <div className="small">
          <strong>For:</strong> {r.purpose}
        </div>
        {r.files.length > 0 && (
          <div className="br-links small">
            {r.files.map((f) => (
              <a key={f} href={f} target="_blank" rel="noreferrer noopener" className="mono">
                {f}
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="card stack-sm">
        <h3>What happened</h3>
        <ul className="br-time">
          {r.events.map((e, i) => (
            <li key={i}>
              <span className="muted">{fmtTime(e.at)}</span>
              <span>
                {e.label}
                {e.by ? <span className="muted"> · {e.by}</span> : null}
                {e.note && <div className="note-text">{e.note}</div>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function VhDecide({ decide }: { decide: { sendOn: (note: string) => Promise<unknown>; decline: (note: string) => Promise<unknown> } }) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (p: Promise<unknown>) => {
    setBusy(true);
    setErr("");
    p.catch((e) => setErr(errOf(e))).finally(() => setBusy(false));
  };
  return (
    <div className="card stack-sm">
      <h3>Your DSA asked for this: send it on to Branding?</h3>
      <p className="muted small">Check the brief makes sense and is something Branding should make. Sending it on puts it in the Brand lead's queue.</p>
      <label>
        Note <span className="muted small">(optional for Branding, needed to decline: your DSA sees why)</span>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy} onClick={() => go(decide.sendOn(note))}>
          Send on to Branding
        </button>
        <button className="btn" disabled={busy || !note.trim()} onClick={() => go(decide.decline(note))}>
          Decline
        </button>
      </div>
    </div>
  );
}

function RetryButton({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="actions start" style={{ marginTop: 6 }}>
      <button className="btn small" disabled={busy} onClick={() => (setBusy(true), void onRetry().finally(() => setBusy(false)))}>
        {busy ? "Trying…" : "Try again now"}
      </button>
    </div>
  );
}

function NextStep({ r, acts, lead }: { r: BrandingView; acts?: Acts; lead?: (allow: boolean, note: string) => Promise<unknown> }) {
  const [mode, setMode] = useState<"" | "accept" | "changes">("");
  const [speed, setSpeed] = useState<number | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [brief, setBrief] = useState(r.next === "revise" ? r.brief : "");
  const [files, setFiles] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (p: Promise<unknown>) => {
    setBusy(true);
    setErr("");
    p.catch((e) => setErr(errOf(e))).finally(() => setBusy(false));
  };

  if (r.next === "waiting_brand_lead") {
    return (
      <div className="card stack-sm">
        <h3>Round {r.rounds + 1} of changes: the Brand lead decides</h3>
        <p className="muted small">After {r.rounds} rounds of changes, the Brand lead decides whether another goes ahead.</p>
        {r.extraBrief && <p className="pre">{r.extraBrief}</p>}
        {lead && (
          <>
            <label>
              Note for the requester <span className="muted small">(needed to close it)</span>
              <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {err && <div className="alert">{err}</div>}
            <div className="actions start">
              <button className="btn primary" disabled={busy} onClick={() => go(lead(true, note))}>
                Allow this round
              </button>
              <button className="btn" disabled={busy} onClick={() => go(lead(false, note))}>
                Close the request
              </button>
            </div>
          </>
        )}
      </div>
    );
  }
  if (!acts) return null;

  if (r.next === "revise") {
    return (
      <div className="card stack-sm">
        <h3>Branding asked you to change the brief</h3>
        <p className="note">{r.changesAsked}</p>
        <label>
          New brief
          <textarea rows={6} value={brief} onChange={(e) => setBrief(e.target.value)} />
        </label>
        <label>
          More Drive links <span className="muted small">(optional, one per line)</span>
          <textarea rows={2} className="mono" value={files} onChange={(e) => setFiles(e.target.value)} />
        </label>
        {err && <div className="alert">{err}</div>}
        <div className="actions start">
          <button className="btn primary" disabled={busy} onClick={() => go(acts.revise({ brief, files: linesOf(files) }))}>
            Send the new brief
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="card stack-sm">
      <h3>It's delivered: is it right?</h3>
      {!mode && (
        <div className="actions start">
          <button className="btn primary" onClick={() => setMode("accept")}>
            Accept and rate
          </button>
          <button className="btn" onClick={() => setMode("changes")}>
            Ask for changes
          </button>
        </div>
      )}
      {mode === "accept" && (
        <>
          <p className="muted small">Rate it from 0 (poor) to 5 (excellent). Accepting closes the request.</p>
          <Rating label="How quickly did it come?" value={speed} onChange={setSpeed} />
          <Rating label="How good is it?" value={quality} onChange={setQuality} />
          <label>
            Comment <span className="muted small">(optional)</span>
            <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button className="btn primary" disabled={busy || speed === null || quality === null} onClick={() => go(acts.accept({ speed: speed!, quality: quality!, comment }))}>
              Accept
            </button>
            <button className="btn ghost" onClick={() => setMode("")}>
              Back
            </button>
          </div>
        </>
      )}
      {mode === "changes" && (
        <>
          <p className="muted small">
            {r.freeRoundsLeft > 0
              ? `${r.freeRoundsLeft} round${r.freeRoundsLeft === 1 ? "" : "s"} of changes left. After that, the Brand lead decides on more.`
              : "You've had the rounds of changes included. The Brand lead will decide whether this one goes ahead."}
          </p>
          <label>
            What should change?
            <textarea rows={5} value={brief} onChange={(e) => setBrief(e.target.value)} />
          </label>
          <label>
            Drive links <span className="muted small">(optional, one per line)</span>
            <textarea rows={2} className="mono" value={files} onChange={(e) => setFiles(e.target.value)} />
          </label>
          {err && <div className="alert">{err}</div>}
          <div className="actions start">
            <button className="btn primary" disabled={busy || !brief.trim()} onClick={() => go(acts.changes({ brief, files: linesOf(files) }))}>
              {r.freeRoundsLeft > 0 ? "Send the changes" : "Ask the Brand lead"}
            </button>
            <button className="btn ghost" onClick={() => setMode("")}>
              Back
            </button>
          </div>
        </>
      )}
    </div>
  );
}
