import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Empty, Pill, errText, fmtTime } from "../shared/ui";

type Status = "queued" | "sent" | "failed";

export function Outbox({ canRetry }: { canRetry: boolean }) {
  const [status, setStatus] = useState<Status | "">("");
  const rows = useQuery(api.emails.outbox, { status: status || undefined });
  const retry = useMutation(api.emails.retry);
  const [err, setErr] = useState("");

  return (
    <section className="stack">
      <div>
        <h1>Outbox</h1>
        <p className="muted">Every email NB 360 sends, with its Gmail message id once sent.</p>
      </div>
      <div className="chips" role="group" aria-label="Filter by status">
        {(["", "queued", "sent", "failed"] as const).map((s) => (
          <button key={s || "all"} className={status === s ? "chip on" : "chip"} onClick={() => setStatus(s)}>
            {s ? s[0].toUpperCase() + s.slice(1) : "All"}
          </button>
        ))}
      </div>
      {err && <div className="alert">{err}</div>}
      {rows === undefined ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>No emails here.</Empty>
      ) : (
        <table className="tbl card">
          <thead>
            <tr>
              <th>Created</th>
              <th>Template</th>
              <th>To</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s._id}>
                <td>{fmtTime(s._creationTime)}</td>
                <td>{s.templateName}</td>
                <td className="small">{s.to.join(", ")}</td>
                <td>
                  {s.status === "sent" && <Pill tone="ok">Sent {s.sentAt ? fmtTime(s.sentAt) : ""}</Pill>}
                  {s.status === "queued" && <Pill tone="wait">Queued</Pill>}
                  {s.status === "failed" && <Pill tone="bad">Failed</Pill>}
                  {s.error && <div className="muted small">{s.error}</div>}
                  {s.gmailMessageId && <div className="muted small mono">{s.gmailMessageId}</div>}
                </td>
                <td className="actions">
                  {canRetry && s.status === "failed" && (
                    <button
                      className="btn"
                      onClick={() => retry({ id: s._id }).catch((e) => setErr(errText(e)))}
                    >
                      Retry
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
