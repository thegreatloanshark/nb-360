import { useState } from "react";
import { api, useMutation, useQuery } from "./data";
import { Empty, Pill, errText, fmtDate } from "../shared/ui";

const ROLES: { id: string; label: string }[] = [
  { id: "crm", label: "CRM" },
  { id: "payouts", label: "Payouts" },
  { id: "banking_alliance", label: "Banking Alliance (also Collections)" },
  { id: "collections", label: "Collections" },
  { id: "program_management", label: "Program Management" },
  { id: "bfa", label: "BFA" },
  { id: "city_ops", label: "City Ops" },
  { id: "leadership", label: "Leadership (sees every ticket)" },
  { id: "branding", label: "Branding (sees every ticket)" },
  { id: "staff", label: "Staff (sees every ticket)" },
  { id: "operations", label: "Operations (sees every ticket)" },
];
const roleLabel = (r: string) => ROLES.find((x) => x.id === r)?.label.replace(/ \(.*\)$/, "") ?? r;

/**
 * Super admin only: who can use NB 360. Adding someone sends them one Clerk invitation email,
 * valid for 15 days, with no resend. Once they join, they stay signed in for 30 days at a time.
 */
export function People() {
  const people = useQuery(api.people.list);
  const add = useMutation(api.people.add);
  const update = useMutation(api.people.update);
  const [form, setForm] = useState({ name: "", email: "", role: "crm" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await add(form);
      setMsg({ ok: true, text: r.invited ? `Invite sent to ${form.email}. It works once and expires in 15 days.` : (r.note ?? "Added.") });
      setForm({ name: "", email: "", role: form.role });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div>
        <h1>People</h1>
        <p className="muted">
          Adding a person sends one invitation email from Clerk. It works once and expires after 15 days, and it can't be resent. After
          joining, people sign in with their email and password and stay signed in for 30 days at a time.
        </p>
      </div>

      <div className="card stack-sm form-narrow">
        <h3>Add a person</h3>
        <div className="grid2">
          <label>
            Name
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Priya Sharma" />
          </label>
          <label>
            Work email
            <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="priya@nobroker.in" type="email" />
          </label>
          <label>
            Team or role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {msg && <div className={msg.ok ? "alert ok" : "alert"}>{msg.text}</div>}
        <div className="actions start">
          <button className="btn primary" disabled={busy || !form.name.trim() || !form.email.trim()} onClick={() => void submit()}>
            {busy ? "Sending…" : "Add and send invite"}
          </button>
        </div>
      </div>

      {people === undefined ? (
        <Empty>Loading…</Empty>
      ) : (
        <div className="card">
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Team or role</th>
                <th>Status</th>
                <th>Access</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p._id}>
                  <td>
                    {p.name}
                    <div className="muted small">{p.email}</div>
                  </td>
                  <td>
                    {p.superAdmin ? (
                      "Super admin"
                    ) : (
                      <select
                        value={p.role}
                        aria-label={`Team or role for ${p.name}`}
                        onChange={(e) => void update({ id: p._id, role: e.target.value }).catch((er) => alert(errText(er)))}
                      >
                        {ROLES.map((r) => (
                          <option key={r.id} value={r.id}>
                            {roleLabel(r.id)}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    {p.status === "joined" && <Pill tone="ok">Joined</Pill>}
                    {p.status === "invited" && (
                      <>
                        <Pill tone="wait">Invited</Pill>
                        <div className="muted small">Expires {fmtDate(p.inviteExpiresAt!)}</div>
                      </>
                    )}
                    {p.status === "expired" && <Pill tone="bad">Invite expired</Pill>}
                    {p.status === "not_invited" && <Pill tone="plain">No invite</Pill>}
                  </td>
                  <td>
                    {p.superAdmin ? (
                      <span className="muted small">Always</span>
                    ) : (
                      <button
                        className="btn"
                        onClick={() => void update({ id: p._id, active: !p.active }).catch((er) => alert(errText(er)))}
                      >
                        {p.active ? "Remove access" : "Give access back"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
