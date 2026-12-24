import React, { useRef, useState } from "react";

/**
 * Attachments on tickets: pick up to 5 files (PDF, JPG, PNG, HEIC; 10 MB each). Each uploads as soon as it's
 * picked; the form sends the [{id, claim}] it gets back with the ticket or reply.
 */
export type Uploaded = { id: string; claim: string; name: string; size: number; type: string };
export type FileRef = { id: string; name: string; size: number; type: string };

export const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif";

export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

async function uploadOne(f: File): Promise<Uploaded> {
  if (f.size > MAX_BYTES) throw new Error(`${f.name} is over 10 MB.`);
  const r = await fetch("/upload", { method: "POST", headers: { "x-file-name": encodeURIComponent(f.name) }, body: f });
  const body = (await r.json().catch(() => ({}))) as { data?: Uploaded; error?: string };
  if (!r.ok || !body.data) throw new Error(body.error ?? `Couldn't upload ${f.name}.`);
  return body.data;
}

/** The picked files, uploaded. `value` and `onChange` hold the list the form sends. */
export function FilePicker({ value, onChange, disabled }: { value: Uploaded[]; onChange: (v: Uploaded[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr("");
    const room = MAX_FILES - value.length;
    const files = [...list].slice(0, room);
    if (list.length > room) setErr(`Up to ${MAX_FILES} files at a time.`);
    setBusy(files.length);
    let next = value;
    for (const f of files) {
      try {
        next = [...next, await uploadOne(f)];
        onChange(next);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy((b) => b - 1);
      }
    }
    if (input.current) input.current.value = "";
  };
  return (
    <div className="files-pick">
      {value.length > 0 && (
        <ul className="files">
          {value.map((f) => (
            <li key={f.id}>
              <span className="file-name">{f.name}</span> <span className="muted small">{fileSize(f.size)}</span>
              <button type="button" className="linkish muted" aria-label={`Remove ${f.name}`} onClick={() => onChange(value.filter((x) => x.id !== f.id))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="files-row">
        <button type="button" className="btn small" disabled={disabled || busy > 0 || value.length >= MAX_FILES} onClick={() => input.current?.click()}>
          {busy > 0 ? "Uploading…" : "Attach files"}
        </button>
        <span className="muted small">PDF, JPG, PNG or HEIC · up to {MAX_FILES}, 10 MB each</span>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => void pick(e.target.files)} />
      </div>
      {err && <div className="alert small">{err}</div>}
    </div>
  );
}

/** Attached files; opening one fetches it with `headers` (the reference, or the sign-in token) and shows it. */
export function FileList({ files, headers }: { files: FileRef[]; headers: () => Promise<Record<string, string>> }) {
  const [err, setErr] = useState("");
  if (!files.length) return null;
  const open = async (f: FileRef) => {
    setErr("");
    // Open the tab now, while the click still counts, then fill it once the file arrives.
    const tab = window.open("", "_blank");
    try {
      const r = await fetch(`/files/${f.id}`, { headers: await headers() });
      if (!r.ok) throw new Error("Couldn't open the file.");
      const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: f.type }));
      if (tab && f.type !== "image/heic") tab.location.href = url;
      else {
        tab?.close();
        const a = document.createElement("a");
        a.href = url;
        a.download = f.name;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      setErr((e as Error).message);
    }
  };
  return (
    <div className="files-list">
      <ul className="files">
        {files.map((f) => (
          <li key={f.id}>
            <button type="button" className="linkish file-name" onClick={() => void open(f)}>
              {f.name}
            </button>{" "}
            <span className="muted small">{fileSize(f.size)}</span>
          </li>
        ))}
      </ul>
      {err && <div className="alert small">{err}</div>}
    </div>
  );
}
