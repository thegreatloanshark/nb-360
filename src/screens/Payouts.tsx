import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Empty, errText, fmtDate, rupees } from "../shared/ui";

export function Payouts() {
  const rows = useQuery(api.referrals.pendingPayouts);
  const decide = useMutation(api.referrals.decidePayout);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function go(approvalId: Id<"approvals">, approve: boolean) {
    let note: string | undefined;
    if (!approve) {
      const n = prompt("Reason for not approving (kept on record, not emailed):");
      if (n === null) return;
      note = n;
    }
    setBusy(approvalId);
    setErr("");
    try {
      await decide({ approvalId, approve, note });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="stack">
      <div>
        <h1>Payout approvals</h1>
        <p className="muted">Paid-out stages from NB Referrals wait here. Approving one emails the VH.</p>
      </div>
      {err && <div className="alert">{err}</div>}
      {rows === undefined ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>Nothing waiting for approval.</Empty>
      ) : (
        <table className="tbl card">
          <thead>
            <tr>
              <th>Partner</th>
              <th>VH</th>
              <th>Payout stage</th>
              <th>Amount</th>
              <th>Reached</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.approvalId}>
                <td>
                  <strong>{r.milestone.partnerName}</strong>
                  <div className="muted small">{r.milestone.partnerRef}</div>
                </td>
                <td>
                  {r.vhName}
                  <div className="muted small">{r.vhEmail}</div>
                </td>
                <td>{r.milestone.payoutStage}</td>
                <td>{rupees(r.milestone.amount)}</td>
                <td>{fmtDate(r.milestone.reachedAt)}</td>
                <td className="actions">
                  <button className="btn primary" disabled={busy === r.approvalId} onClick={() => go(r.approvalId, true)}>
                    Approve
                  </button>
                  <button className="btn" disabled={busy === r.approvalId} onClick={() => go(r.approvalId, false)}>
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
