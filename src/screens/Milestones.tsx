import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { EmailState, Empty, Pill, STAGE_LABEL, fmtDate, rupees } from "../ui";

const STEPS = ["leads_100", "onboarded", "business", "paid_out"] as const;

export function Milestones({ seeAll }: { seeAll: boolean }) {
  const [vhId, setVhId] = useState<Id<"people"> | "">("");
  const rows = useQuery(api.referrals.list, { vhId: vhId || undefined });
  const vhs = useQuery(api.people.vhs, seeAll ? {} : "skip");

  const partners = useMemo(() => {
    const map = new Map<string, NonNullable<typeof rows>>();
    for (const r of rows ?? []) {
      const list = map.get(r.partnerRef) ?? [];
      list.push(r);
      map.set(r.partnerRef, list);
    }
    return [...map.values()].map((list) => ({
      ref: list[0].partnerRef,
      name: list[0].partnerName,
      vhName: list[0].vhName,
      latest: Math.max(...list.map((r) => r.reachedAt)),
      list: list.sort((a, b) => a.reachedAt - b.reachedAt),
    })).sort((a, b) => b.latest - a.latest);
  }, [rows]);

  return (
    <section className="stack">
      <div className="bar">
        <div>
          <h1>{seeAll ? "Referral milestones" : "My milestones"}</h1>
          <p className="muted">
            Each partner you referred, from 100 leads to paid out. Updates arrive from NB Referrals.
          </p>
        </div>
        {seeAll && (
          <select value={vhId} onChange={(e) => setVhId(e.target.value as Id<"people"> | "")} aria-label="VH">
            <option value="">All VHs</option>
            {vhs?.map((v) => (
              <option key={v._id} value={v._id}>
                {v.name}
                {v.vertical ? ` · ${v.vertical}` : ""}
              </option>
            ))}
          </select>
        )}
      </div>

      {rows === undefined ? (
        <Empty>Loading…</Empty>
      ) : partners.length === 0 ? (
        <Empty>No referral milestones yet. They appear here as soon as NB Referrals sends them.</Empty>
      ) : (
        partners.map((p) => {
          const reached = new Map(p.list.filter((r) => r.stage !== "paid_out").map((r) => [r.stage, r]));
          const payouts = p.list.filter((r) => r.stage === "paid_out");
          return (
            <article key={p.ref} className="card">
              <div className="card-head">
                <h2>{p.name}</h2>
                {seeAll && <span className="muted">VH: {p.vhName}</span>}
              </div>
              <ol className="steps">
                {STEPS.map((s) => {
                  const r = s === "paid_out" ? payouts.find((x) => x.approvalStatus === "approved") : reached.get(s);
                  return (
                    <li key={s} className={r ? "done" : ""}>
                      <span className="dot" />
                      <span className="step-name">{STAGE_LABEL[s]}</span>
                      <span className="muted small">{r ? fmtDate(r.reachedAt) : "—"}</span>
                    </li>
                  );
                })}
              </ol>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {p.list.map((r) => (
                    <tr key={r._id}>
                      <td>
                        {STAGE_LABEL[r.stage]}
                        {r.payoutStage ? ` · ${r.payoutStage}` : ""}
                      </td>
                      <td>{fmtDate(r.reachedAt)}</td>
                      <td>{rupees(r.amount)}</td>
                      <td className="pills">
                        {r.stage === "paid_out" && r.approvalStatus === "pending" && <Pill tone="wait">Awaiting approval</Pill>}
                        {r.stage === "paid_out" && r.approvalStatus === "rejected" && <Pill tone="bad">Not approved</Pill>}
                        {(r.stage !== "paid_out" || r.approvalStatus === "approved") && (
                          <EmailState status={r.emailStatus} error={r.emailError} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </article>
          );
        })
      )}
    </section>
  );
}
