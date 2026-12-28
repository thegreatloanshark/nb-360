import { useEffect, useRef, useState } from "react";
import { useClerk, useUser } from "@clerk/react";
import { api, useMutation, useQuery } from "./data";
import { TEAM_LABEL } from "./ticketRules";
import { Avatar, Empty, Pill, errText, fmtDate } from "../shared/ui";

/**
 * The signed-in person's profile window, opened from their name at the top right: name and photo
 * (editable), email, team and joining date, their ticket stats and recent tickets, password, sign out.
 * Email and team are set by the super admin in People.
 */
export function Profile({ onClose }: { onClose: () => void }) {
  const data = useQuery(api.profile.get);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    dialog.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Your profile" tabIndex={-1} ref={dialog}>
        <div className="modal-head">
          <h2>Your profile</h2>
          <button className="btn ghost" onClick={onClose} aria-label="Close">
            Close
          </button>
        </div>
        {data === undefined ? (
          <Empty>Loading…</Empty>
        ) : (
          <>
            <Identity person={data.person} />
            <Away />
            <Stats stats={data.stats} />
            <Recent rows={data.recent} onOpen={onClose} />
            <Password />
            <div className="actions start">
              <SignOutButton />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type Person = { name: string; email: string; roleLabel: string; imageUrl: string | null; joinedAt: number };

function Identity({ person }: { person: Person }) {
  const { user } = useUser();
  const update = useMutation(api.profile.update);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(person.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const saveName = async () => {
    setBusy(true);
    setErr("");
    try {
      await update({ name });
      // Keep Clerk's copy in step (best effort; NB 360 shows its own copy).
      const [firstName, ...rest] = name.trim().split(/\s+/);
      await user?.update({ firstName, lastName: rest.join(" ") }).catch(() => undefined);
      setEditing(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const setPhoto = async (f: File | null) => {
    if (!user) return;
    setErr("");
    if (f && !f.type.startsWith("image/")) return setErr("Choose an image file (JPG or PNG).");
    if (f && f.size > 5 * 1024 * 1024) return setErr("Choose a photo under 5 MB.");
    setBusy(true);
    try {
      await user.setProfileImage({ file: f });
      await user.reload();
      await update({ imageUrl: f ? user.imageUrl : null });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };

  return (
    <div className="stack-sm">
      <div className="profile-id">
        <div className="photo">
          <Avatar name={person.name} url={person.imageUrl} size={72} />
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void setPhoto(e.target.files?.[0] ?? null)} />
          <button className="linkish small" disabled={busy} onClick={() => file.current?.click()}>
            {person.imageUrl ? "Change photo" : "Add photo"}
          </button>
          {person.imageUrl && (
            <button className="linkish small" disabled={busy} onClick={() => void setPhoto(null)}>
              Remove
            </button>
          )}
        </div>
        <div className="facts">
          {editing ? (
            <div className="actions start">
              <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" autoFocus />
              <button className="btn primary" disabled={busy || !name.trim()} onClick={() => void saveName()}>
                Save
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  setEditing(false);
                  setName(person.name);
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <div>
              <strong style={{ fontSize: 18 }}>{person.name}</strong>{" "}
              <button className="linkish small" onClick={() => setEditing(true)}>
                Edit name
              </button>
            </div>
          )}
          <div className="muted">{person.email}</div>
          <div>
            <Pill tone="plain">{person.roleLabel}</Pill> <span className="muted small">Joined {fmtDate(person.joinedAt)}</span>
          </div>
          <div className="muted small">Your email and team are set by the super admin.</div>
        </div>
      </div>
      {err && <div className="alert">{err}</div>}
    </div>
  );
}

type StatsT = {
  raised: number;
  raisedOpen: number;
  handled: number;
  handledOpen: number;
  ratedCount: number;
  avgTat: number | null;
  avgQuality: number | null;
};

function Stats({ stats }: { stats: StatsT }) {
  return (
    <div className="stack-sm">
      <h3>My tickets</h3>
      <div className="stat-tiles">
        <div className="card">
          <div className="muted small">Raised</div>
          <div className="n">{stats.raised}</div>
          <div className="muted small">{stats.raisedOpen} open</div>
        </div>
        <div className="card">
          <div className="muted small">Handled (assigned to me)</div>
          <div className="n">{stats.handled}</div>
          <div className="muted small">{stats.handledOpen} open</div>
        </div>
        <div className="card">
          <div className="muted small">Average TAT rating</div>
          <div className="n">{stats.avgTat ?? "–"}<span className="muted small"> / 5</span></div>
          <div className="muted small">{stats.ratedCount ? `from ${stats.ratedCount} closed` : "No ratings yet"}</div>
        </div>
        <div className="card">
          <div className="muted small">Average quality rating</div>
          <div className="n">{stats.avgQuality ?? "–"}<span className="muted small"> / 5</span></div>
          <div className="muted small">{stats.ratedCount ? `from ${stats.ratedCount} closed` : "No ratings yet"}</div>
        </div>
      </div>
    </div>
  );
}

type RecentRow = {
  _id: string;
  no: string;
  subject: string;
  fromTeam: keyof typeof TEAM_LABEL;
  toTeam: keyof typeof TEAM_LABEL;
  status: "open" | "resolved" | "closed" | "deleted";
  overdue: boolean;
  lastActivityAt: number;
  mine: "raised" | "handled";
};

function Recent({ rows, onOpen }: { rows: RecentRow[]; onOpen: () => void }) {
  return (
    <div className="stack-sm">
      <h3>Recent activity</h3>
      {rows.length === 0 ? (
        <p className="muted small">No tickets yet.</p>
      ) : (
        <ul className="recent">
          {rows.map((t) => (
            <li key={t._id}>
              <button
                onClick={() => {
                  onOpen();
                  location.hash = `tickets:${t._id}`;
                }}
              >
                <span>
                  <strong className="mono">{t.no}</strong> {t.subject}
                  <span className="muted small">
                    {" "}
                    · {t.mine === "raised" ? "raised by me" : "assigned to me"} · {TEAM_LABEL[t.fromTeam]} → {TEAM_LABEL[t.toTeam]}
                  </span>
                </span>
                <span className="small">
                  {t.status === "closed" ? <Pill tone="plain">Closed</Pill> : t.overdue ? <Pill tone="bad">Overdue</Pill> : <Pill tone="wait">Open</Pill>}{" "}
                  <span className="muted">{fmtDate(t.lastActivityAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Password() {
  const { user } = useUser();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const has = user.passwordEnabled;

  const save = async () => {
    setMsg(null);
    if (next !== again) return setMsg({ ok: false, text: "The two new passwords don't match." });
    setBusy(true);
    try {
      await user.updatePassword({ newPassword: next, ...(has ? { currentPassword: current } : {}), signOutOfOtherSessions: true });
      setCurrent("");
      setNext("");
      setAgain("");
      setMsg({ ok: true, text: has ? "Password changed. Other devices were signed out." : "Password set. Sign in with it from now on." });
    } catch (e) {
      const clerk = (e as { errors?: { longMessage?: string; message?: string }[] }).errors?.[0];
      setMsg({ ok: false, text: clerk?.longMessage ?? clerk?.message ?? errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack-sm">
      <h3>{has ? "Change password" : "Set a password"}</h3>
      <p className="muted small">At least 15 characters.{has ? " Changing it signs you out on your other devices." : ""}</p>
      <div className="grid2">
        {has && (
          <label>
            Current password
            <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
        )}
        <label>
          New password
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label>
          New password again
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
      </div>
      {msg && <div className={msg.ok ? "alert ok" : "alert"}>{msg.text}</div>}
      <div className="actions start">
        <button className="btn primary" disabled={busy || !next || !again || (has && !current)} onClick={() => void save()}>
          {busy ? "Saving…" : has ? "Change password" : "Set password"}
        </button>
      </div>
    </div>
  );
}

function SignOutButton() {
  const { signOut } = useClerk();
  return (
    <button className="btn" onClick={() => void signOut({ redirectUrl: "/" })}>
      Sign out
    </button>
  );
}

/** Away: routing skips you, so new tickets go to your team admin's queue until you're back. */
function Away() {
  const me = useQuery(api.people.me);
  const setAway = useMutation(api.routing.setAway);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  if (!me?.access) return null;
  const away = me.away.away;
  return (
    <section className="stack-sm">
      <h3>Availability</h3>
      <p className="muted small">
        {away ? `You're marked away${me.away.note ? `: ${me.away.note}` : ""}. New tickets go to your team admin's queue.` : "You're available. Mark yourself away when you're on leave, so new tickets go to your team admin's queue."}
      </p>
      <div className="actions start">
        {!away && <input aria-label="Away note" placeholder="Note (optional), e.g. On leave till Monday" value={note} onChange={(e) => setNote(e.target.value)} />}
        <button
          className="btn"
          onClick={async () => {
            setErr("");
            try {
              await setAway({ away: !away, note });
              setNote("");
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {away ? "I'm back" : "Mark me away"}
        </button>
      </div>
      {err && <div className="alert">{err}</div>}
    </section>
  );
}
