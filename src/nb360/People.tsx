import { useState } from "react";
import { api, setViewingAs, useMutation, useQuery, type ResultOf } from "./data";
import { Empty, Pill, errText, fmtDate, fmtTime } from "../shared/ui";

const SHEET_URL = "https://docs.google.com/spreadsheets/d/14rLzbAurNGG2gFCFT3ETCnlkUMNSL3NCjgsGic91nHE/edit";

/**
 * Super admin only, read-only: who can use NB 360. Access is managed in the NB360 tab of the NB360 sheet
 * (Team and Leadership tables), synced every 5 minutes; new people get one Clerk invite (15 days, no resend).
 */
export function People() {
  const people = useQuery(api.people.list);
  const lastSync = people?.reduce((m, p) => Math.max(m, p.syncedAt ?? 0), 0) || null;
  const active = people?.filter((p) => p.active) ?? [];
  const removed = people?.filter((p) => !p.active) ?? [];

  return (
    <div className="stack">
      <div>
        <h1>People</h1>
        <p className="muted">
          Managed in the NB360 sheet: add, change or remove people in its Team and Leadership tables, and NB 360 follows within 5
          minutes. New people get one Clerk invite that works once and expires after 15 days.{" "}
          <a href={SHEET_URL} target="_blank" rel="noreferrer">
            Open the NB360 sheet
          </a>
          {lastSync ? <span> · Last synced {fmtTime(lastSync)}</span> : null}
        </p>
      </div>

      {people === undefined ? (
        <Empty>Loading…</Empty>
      ) : (
        <>
          <PeopleTable title={`Has access (${active.length})`} rows={active} />
          {removed.length > 0 && <PeopleTable title={`No access: not in the sheet (${removed.length})`} rows={removed} />}
        </>
      )}
    </div>
  );
}

type Row = ResultOf<"people.list">[number];

function PeopleTable({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      <table className="tbl">
        <thead>
          <tr>
            <th>Name</th>
            <th>Team or role</th>
            <th>Acts for</th>
            <th>Location</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p._id}>
              <td>
                {p.name}
                <div className="muted small">{p.email}</div>
              </td>
              <td>{p.superAdmin ? "Super admin" : p.roleLabel}</td>
              <td>
                {p.superAdmin ? "Everything" : p.adminOf.length ? p.adminOf.join(", ") : <span className="muted">{p.readsAll ? "Reads every ticket" : "Own team"}</span>}
              </td>
              <td>{p.locations.length ? p.locations.join(", ") : <span className="muted">—</span>}</td>
              <td>
                {p.status === "joined" && <Pill tone="ok">Joined</Pill>}
                {p.status === "invited" && (
                  <>
                    <Pill tone="wait">Invited</Pill>
                    <div className="muted small">Expires {fmtDate(p.inviteExpiresAt!)}</div>
                  </>
                )}
                {p.status === "expired" && <Pill tone="bad">Invite expired</Pill>}
                {p.status === "not_invited" && <Pill tone="plain">No invite yet</Pill>}
                {p.active && (p.status === "expired" || p.status === "not_invited") && <Reinvite id={p._id} name={p.name} />}
                {p.active && !p.superAdmin && <ViewAs id={p._id} name={p.name} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Opens NB 360 as this person sees it, read-only, in this tab until "Stop viewing". Each start is in the audit log. */
function ViewAs({ id, name }: { id: string; name: string }) {
  const start = useMutation(api.admin.viewAs);
  const [err, setErr] = useState("");
  return (
    <div>
      <button
        className="btn small ghost"
        onClick={() =>
          start({ id })
            .then(async (v) => setViewingAs(await v))
            .catch((e) => setErr(errText(e)))
        }
        aria-label={`View NB 360 as ${name}`}
      >
        View as
      </button>
      {err && <div className="alert small">{err}</div>}
    </div>
  );
}

/** One fresh invite (15 days) for someone whose first invite expired. */
function Reinvite({ id, name }: { id: string; name: string }) {
  const reinvite = useMutation(api.people.reinvite);
  const [state, setState] = useState<{ busy?: boolean; msg?: string; ok?: boolean }>({});
  if (state.ok) return <div className="muted small">{state.msg}</div>;
  return (
    <div>
      <button
        className="btn small"
        disabled={state.busy}
        onClick={() => {
          setState({ busy: true });
          reinvite({ id })
            .then(async (r) => setState({ ok: true, msg: `New invite sent; expires ${fmtDate((await r).expiresAt)}.` }))
            .catch((e) => setState({ msg: errText(e) }));
        }}
        aria-label={`Send ${name} a new invite`}
      >
        {state.busy ? "Sending…" : "Send a new invite"}
      </button>
      {state.msg && <div className="alert small">{state.msg}</div>}
    </div>
  );
}
