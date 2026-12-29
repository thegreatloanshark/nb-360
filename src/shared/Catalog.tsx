/**
 * The bank catalog: payout conditions per bank and product, copied from the NB Catalog. One view for staff (Bank
 * rules), VHs (VH360) and DSAs (their VH's help link). Search covers banks, products, codes, cities and conditions;
 * the group chips narrow to a product group. Bank contacts are never part of it.
 */
import { useMemo, useState } from "react";
import { fmtTime } from "./ui";

type Product = {
  id: string; product: string; variant: string; group: string; code: string; payout: string; grossNet: string; capping: string; topSlab: string;
  paymentType: string; timeline: string; cities: string; summary: string; conditions: string; login: string; clawback: string;
};
export type CatalogData = { banks: { bank: string; kind: string; products: Product[] }[]; products: number; copiedAt: number | null; sourceSyncedAt: number | null };

const GROUPS: Record<string, string> = { HL: "Home loan", LAP: "LAP", BL: "Business loan", PL: "Personal loan", OTHER: "Other" };
const KINDS = ["Public", "Private", "NBFC"];

export function Catalog({ data, intro, onRequest }: { data: CatalogData; intro?: string; onRequest?: (bank: string, p: Product) => void }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [kind, setKind] = useState("");
  const groups = useMemo(() => [...new Set(data.banks.flatMap((b) => b.products.map((p) => p.group)).filter(Boolean))], [data]);
  const kinds = KINDS.filter((k) => data.banks.some((b) => b.kind === k));
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    return data.banks
      .filter((b) => !kind || b.kind === kind)
      .map((b) => ({
        ...b,
        products: b.products.filter(
          (p) => (!group || p.group === group) && words.every((w) => `${b.bank} ${b.kind} ${Object.values(p).join(" ")}`.toLowerCase().includes(w)),
        ),
      }))
      .filter((b) => b.products.length);
  }, [data, q, group, kind]);
  const count = shown.reduce((n, b) => n + b.products.length, 0);

  if (!data.products) return <p className="muted">The bank catalog hasn't been copied into NB 360 yet.</p>;
  return (
    <div className="stack catalog">
      {intro && <p className="muted">{intro}</p>}
      <div className="bar">
        <input className="search" value={q} placeholder="Search bank, product, code or city" onChange={(e) => setQ(e.target.value)} aria-label="Search the catalog" />
        <span className="muted small">
          {data.sourceSyncedAt ? `Catalog updated ${fmtTime(data.sourceSyncedAt)}` : data.copiedAt ? `Copied ${fmtTime(data.copiedAt)}` : ""}
        </span>
      </div>
      <div className="chips" role="group" aria-label="Product group">
        <button className={!group ? "chip on" : "chip"} onClick={() => setGroup("")}>All products</button>
        {groups.map((g) => (
          <button key={g} className={group === g ? "chip on" : "chip"} onClick={() => setGroup(group === g ? "" : g)}>
            {GROUPS[g] ?? g}
          </button>
        ))}
        {kinds.length > 1 && <span className="chip-gap" />}
        {kinds.length > 1 &&
          kinds.map((k) => (
            <button key={k} className={kind === k ? "chip on" : "chip"} onClick={() => setKind(kind === k ? "" : k)}>
              {k === "NBFC" ? "NBFCs" : `${k} banks`}
            </button>
          ))}
      </div>
      <p className="muted small">
        {shown.length} {shown.length === 1 ? "lender" : "lenders"} · {count} {count === 1 ? "product" : "products"}
      </p>
      {shown.map((b) => (
        <details key={b.bank} className="card cat-bank" open={shown.length <= 3}>
          <summary>
            <b>{b.bank}</b>
            {b.kind && <span className="muted small"> · {b.kind}</span>}
            <span className="cat-rates">
              {b.products.map((p) => (
                <span key={p.id} className="cat-rate">
                  {p.variant || p.product} <b>{p.payout || "—"}</b>
                </span>
              ))}
            </span>
          </summary>
          <div className="stack-sm">
            {b.products.map((p) => (
              <div key={p.id} className="cat-product">
                <div className="cat-head">
                  <h3>{p.variant ? `${p.product} · ${p.variant}` : p.product}</h3>
                  <span className="cat-payout">
                    {p.payout || "—"}
                    {p.grossNet && <span className="muted small"> {p.grossNet.toLowerCase()}</span>}
                  </span>
                  {onRequest && (
                    <button type="button" className="btn small" onClick={() => onRequest(b.bank, p)}>
                      Request a creative
                    </button>
                  )}
                </div>
                <dl className="cat-facts">
                  {p.code && <Fact k="Code" v={p.code} mono />}
                  {p.capping && <Fact k="Capping" v={p.capping} />}
                  {p.topSlab && <Fact k="Top slab" v={p.topSlab} />}
                  {p.paymentType && <Fact k="Paid on" v={p.paymentType === "Spot" ? "Spot" : "MIS"} />}
                  {p.timeline && <Fact k="When paid" v={p.timeline} />}
                  {p.cities && <Fact k="Cities" v={p.cities} />}
                </dl>
                {p.summary && <p className="pre cat-summary">{p.summary}</p>}
                {(p.conditions || p.login || p.clawback) && (
                  <details className="cat-more">
                    <summary>Full conditions{p.clawback ? ", clawback" : ""}{p.login ? ", login process" : ""}</summary>
                    {p.conditions && <Block k="Conditions" v={p.conditions} />}
                    {p.clawback && <Block k="Clawback" v={p.clawback} />}
                    {p.login && <Block k="Login process" v={p.login} />}
                  </details>
                )}
              </div>
            ))}
          </div>
        </details>
      ))}
      {!shown.length && <p className="muted">Nothing matches. Try fewer words.</p>}
    </div>
  );
}

function Fact({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <dt className="muted small">{k}</dt>
      <dd className={mono ? "mono" : undefined}>{v}</dd>
    </div>
  );
}
function Block({ k, v }: { k: string; v: string }) {
  return (
    <div className="cat-block">
      <div className="muted small">{k}</div>
      <p className="pre">{v}</p>
    </div>
  );
}
