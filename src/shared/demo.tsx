import React, { useEffect, useState } from "react";

/**
 * The demo (vite --mode demo, published as a Claude artifact, hosted nowhere): made-up data, no sign-in.
 * The Worker runs in the page (demoBackend.ts). A bar at the top picks who you are viewing as: an NB 360 person,
 * a VH in VH360, or a DSA on a VH's help link. Only a local or demo Worker accepts these headers.
 */
export const DEMO = import.meta.env.VITE_DEMO === "1";

export type Persona = { kind: "staff"; email: string } | { kind: "vh"; code: string } | { kind: "dsa"; slug: string };
type Personas = {
  staff: { name: string; email: string; label: string }[];
  vhs: { name: string; code: string; slug: string }[];
};
const KEY = "nb360.demo.persona";
let current: Persona | null = null;

export function persona(): Persona | null {
  if (current) return current;
  try {
    current = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    current = null;
  }
  return current;
}

export function setPersona(p: Persona) {
  current = p;
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // No storage: the choice lasts until the page reloads.
  }
  return p;
}

/** Who the demo page acts as, for the API. */
export function demoHeaders(): Record<string, string> {
  if (!DEMO) return {};
  const p = persona();
  if (p?.kind === "staff") return { "x-dev-email": p.email };
  if (p?.kind === "vh") return { "x-dev-vh": p.code };
  return {};
}

/** The VH the demo acts as in VH360, if any. */
export const demoVh = () => {
  const p = persona();
  return DEMO && p?.kind === "vh" ? p.code : null;
};

/** The help link the demo DSA is on ("" for the status page). */
export const demoSlug = () => {
  const p = persona();
  return p?.kind === "dsa" ? p.slug : "";
};

const keyOf = (p: Persona | null) => (!p ? "" : p.kind === "staff" ? `staff:${p.email}` : p.kind === "vh" ? `vh:${p.code}` : `dsa:${p.slug}`);

export function DemoBar() {
  const [all, setAll] = useState<Personas | null>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    fetch("/demo/personas")
      .then((r) => r.json())
      .then((b: { data: Personas }) => setAll(b.data))
      .catch(() => setAll(null));
  }, []);
  if (!DEMO) return null;

  const go = (v: string) => {
    const i = v.indexOf(":");
    const [kind, id] = [v.slice(0, i), v.slice(i + 1)];
    setPersona(kind === "staff" ? { kind, email: id } : kind === "vh" ? { kind, code: id } : { kind: "dsa", slug: id });
    history.replaceState(null, "", location.pathname);
    location.reload();
  };
  const reset = () => {
    if (!confirming) return setConfirming(true);
    void fetch("/demo/reset", { method: "POST" }).then(() => location.reload());
  };
  return (
    <div className="demo-bar" role="region" aria-label="Demo">
      <strong>Demo</strong>
      <span className="demo-note">Made-up people and data. Nothing here is real.</span>
      <label>
        Viewing as
        <select value={keyOf(persona())} onChange={(e) => go(e.target.value)}>
          <optgroup label="NB 360 (NoBroker Loans staff)">
            {all?.staff.map((s) => (
              <option key={s.email} value={`staff:${s.email}`}>
                {s.name} · {s.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="VH360 (Vertical Heads)">
            {all?.vhs.map((v) => (
              <option key={v.code} value={`vh:${v.code}`}>
                {v.name} · VH
              </option>
            ))}
          </optgroup>
          <optgroup label="DSA (no sign-in)">
            {all?.vhs.map((v) => (
              <option key={v.slug} value={`dsa:${v.slug}`}>
                A DSA on {v.name}'s help link
              </option>
            ))}
            <option value="dsa:">A DSA checking a reference</option>
          </optgroup>
        </select>
      </label>
      <button className="demo-reset" onClick={reset} onBlur={() => setConfirming(false)}>
        {confirming ? "Click again to reset" : "Reset demo data"}
      </button>
    </div>
  );
}

export function withDemoBar(node: React.ReactNode) {
  return DEMO ? (
    <>
      <DemoBar />
      {node}
    </>
  ) : (
    node
  );
}
