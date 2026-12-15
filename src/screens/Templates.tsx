import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Empty, Pill, errText } from "../shared/ui";

type Audience = "vh" | "internal" | "leadership";
type Draft = { id?: Id<"emailTemplates">; key: string; name: string; subject: string; bodyHtml: string; audience: Audience };
const BLANK: Draft = { key: "", name: "", subject: "", bodyHtml: "<p>Hi {{vhName}},</p>\n<p></p>", audience: "vh" };

export function Templates({ canEdit, canApprove }: { canEdit: boolean; canApprove: boolean }) {
  const rows = useQuery(api.emails.listTemplates);
  const save = useMutation(api.emails.saveTemplate);
  const ask = useMutation(api.emails.requestApproval);
  const decide = useMutation(api.emails.decideTemplate);
  const retire = useMutation(api.emails.retireTemplate);
  const [selected, setSelected] = useState<Id<"emailTemplates"> | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");

  const current = rows?.find((t) => t._id === selected);
  useEffect(() => {
    if (selected === "new") setDraft(BLANK);
    else if (current) {
      setDraft({ id: current._id, key: current.key, name: current.name, subject: current.subject, bodyHtml: current.bodyHtml, audience: current.audience });
    }
    setErr("");
    setSaved("");
    // Only reset the form when the selection changes, not on every live update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, current?._id]);

  const preview = useQuery(api.emails.preview, selected ? { subject: draft.subject, bodyHtml: draft.bodyHtml } : "skip");
  const dirty =
    selected === "new" ||
    (current && (current.subject !== draft.subject || current.bodyHtml !== draft.bodyHtml || current.name !== draft.name || current.key !== draft.key || current.audience !== draft.audience));

  async function run(fn: () => Promise<unknown>, ok: string) {
    setErr("");
    setSaved("");
    try {
      const r = await fn();
      setSaved(ok);
      return r;
    } catch (e) {
      setErr(errText(e));
    }
  }

  return (
    <section className="stack">
      <div className="bar">
        <div>
          <h1>Email templates</h1>
          <p className="muted">
            Branding writes them; leadership approves. Emails only go out from approved templates. Editing an approved
            template sends it back for approval.
          </p>
        </div>
        {canEdit && (
          <button className="btn primary" onClick={() => setSelected("new")}>
            New template
          </button>
        )}
      </div>

      <div className="split">
        <ul className="list card">
          {rows === undefined ? (
            <Empty>Loading…</Empty>
          ) : rows.length === 0 ? (
            <Empty>No templates yet. Run setup:seedTemplates to add the starter set.</Empty>
          ) : (
            rows.map((t) => (
              <li key={t._id}>
                <button className={selected === t._id ? "row on" : "row"} onClick={() => setSelected(t._id)}>
                  <span>
                    <strong>{t.name}</strong>
                    <span className="muted small mono"> {t.key}</span>
                  </span>
                  <span className="pills">
                    {t.status === "approved" && <Pill tone="ok">Approved</Pill>}
                    {t.status === "retired" && <Pill tone="plain">Retired</Pill>}
                    {t.status === "draft" && t.approval?.status === "pending" && <Pill tone="wait">Awaiting approval</Pill>}
                    {t.status === "draft" && t.approval?.status !== "pending" && <Pill tone="plain">Draft</Pill>}
                    {t.waiting > 0 && <Pill tone="bad">{t.waiting} waiting</Pill>}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>

        {selected && (
          <div className="card editor">
            {err && <div className="alert">{err}</div>}
            {saved && <div className="ok">{saved}</div>}
            {current?.approval && current.approval.status !== "pending" && current.approval.note && current.status === "draft" && (
              <div className="note">
                Last decision: {current.approval.status}. “{current.approval.note}”
              </div>
            )}
            <div className="grid2">
              <label>
                Name
                <input value={draft.name} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label>
                Key
                <input value={draft.key} disabled={!canEdit} className="mono" onChange={(e) => setDraft({ ...draft, key: e.target.value })} />
              </label>
              <label>
                Audience
                <select value={draft.audience} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, audience: e.target.value as Audience })}>
                  <option value="vh">VH</option>
                  <option value="internal">Internal</option>
                  <option value="leadership">Leadership</option>
                </select>
              </label>
            </div>
            <label>
              Subject
              <input value={draft.subject} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
            </label>
            <label>
              Body (HTML, use {"{{field}}"} for values)
              <textarea rows={10} className="mono" value={draft.bodyHtml} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, bodyHtml: e.target.value })} />
            </label>
            {current && current.fields.length > 0 && (
              <p className="muted small">
                Fields: {current.fields.map((f) => <code key={f}>{`{{${f}}}`} </code>)}
              </p>
            )}

            <div className="actions">
              {canEdit && (
                <button
                  className="btn primary"
                  disabled={!dirty}
                  onClick={async () => {
                    const id = await run(() => save(draft), "Saved as draft.");
                    if (id) setSelected(id as Id<"emailTemplates">);
                  }}
                >
                  Save draft
                </button>
              )}
              {canEdit && current?.status === "draft" && current.approval?.status !== "pending" && (
                <button className="btn" disabled={!!dirty} onClick={() => run(() => ask({ id: current._id }), "Sent for approval.")}>
                  Send for approval
                </button>
              )}
              {canApprove && current?.approval?.status === "pending" && (
                <>
                  <button className="btn primary" onClick={() => run(() => decide({ id: current._id, decision: "approved" }), "Approved.")}>
                    Approve
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      const note = prompt("What should change?");
                      if (note !== null) run(() => decide({ id: current._id, decision: "changes", note }), "Sent back for changes.");
                    }}
                  >
                    Ask for changes
                  </button>
                </>
              )}
              {canEdit && current && current.status !== "retired" && (
                <button className="btn ghost" onClick={() => confirm("Retire this template? Emails using it will stop.") && run(() => retire({ id: current._id }), "Retired.")}>
                  Retire
                </button>
              )}
            </div>

            <h3>Preview (sample values)</h3>
            {preview && (
              <div className="preview">
                <div className="preview-subject">{preview.subject}</div>
                <iframe title="Email preview" sandbox="" srcDoc={preview.html} />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
