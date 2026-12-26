import React, { useState } from "react";

/** Pieces shared by the DSA help desk (/h, /dsa) and the VH360 desk (/vh360). */

/** The DSA code field, with the same "See example" help as NB Referrals. */
export function DsaCode({ value, onChange }: { value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <label className="dsa-field">
      <span>
        Your DSA code *{" "}
        <button type="button" className="linkish small" aria-expanded={open} onClick={(e) => (e.preventDefault(), setOpen(!open))}>
          See example
        </button>
      </span>
      {open && (
        <span className="dsa-pop" role="dialog" aria-label="Where to find your DSA code" onClick={(e) => (e.preventDefault(), setOpen(false))}>
          <img src={`${import.meta.env.BASE_URL}dsa-code-example.webp`} width={1039} height={1514} alt="FastPay profile page with the DSA code shown as NBST ID under the name" />
          <span className="small">
            Your DSA code is the <strong>NBST ID</strong> on your FastPay profile page.
          </span>
        </span>
      )}
      <input value={value} onChange={onChange} pattern="[A-Za-z0-9_\-]{3,40}" maxLength={40} autoComplete="off" placeholder="Find on FastPay" required />
    </label>
  );
}

/** A reference shown like a flight PNR, with Copy. */
export function Pnr({ refNo, note }: { refNo: string; note?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack-sm dsa-pnr-box">
      <div className="pnr mono">{refNo}</div>
      {note && <div className="muted small">{note}</div>}
      <div className="actions">
        <button
          type="button"
          className="btn small"
          onClick={() =>
            void navigator.clipboard.writeText(refNo).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? "Copied" : "Copy reference"}
        </button>
      </div>
    </div>
  );
}

export function Rating({ label, value, onChange }: { label: string; value: number | null; onChange: (n: number) => void }) {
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

export function CloseForm({ onSubmit, onCancel, speedLabel = "How quickly did we answer?", qualityLabel = "How good was the answer?" }: { onSubmit: (r: { tat: number; quality: number; comment: string }) => Promise<unknown>; onCancel: () => void; speedLabel?: string; qualityLabel?: string }) {
  const [tat, setTat] = useState<number | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack dsa-close">
      <h3>Close and rate (0 = poor, 5 = excellent)</h3>
      <Rating label={speedLabel} value={tat} onChange={setTat} />
      <Rating label={qualityLabel} value={quality} onChange={setQuality} />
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
            onSubmit({ tat: tat!, quality: quality!, comment })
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


/** Reopen a closed query within 7 days, with a reason. */
export function ReopenForm({ onSubmit, onCancel }: { onSubmit: (reason: string) => Promise<unknown>; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack dsa-close">
      <h3>Reopen this query</h3>
      <label>
        What still needs fixing?
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {err && <div className="alert">{err}</div>}
      <div className="actions start">
        <button
          className="btn primary"
          disabled={busy || !reason.trim()}
          onClick={() => {
            setBusy(true);
            setErr("");
            onSubmit(reason)
              .catch((e) => setErr((e as Error).message))
              .finally(() => setBusy(false));
          }}
        >
          Reopen
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
