import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { fmtTime } from "./ui";

/**
 * Wall Kit-style top notifications: the newest unread notice sits in a strip at the top of the
 * page; the bell opens the list, newest first (last in, first out). Opening one marks it read.
 */
export function TopNotifications() {
  const data = useQuery(api.notifications.mine, { limit: 30 });
  const markRead = useMutation(api.notifications.markRead);
  const [open, setOpen] = useState(false);
  if (!data) return null;

  const latest = data.items.find((n) => !n.read);
  const go = (id: Id<"notifications">, link: string) => {
    void markRead({ id });
    setOpen(false);
    if (link.startsWith("#")) location.hash = link.slice(1);
    else location.href = link;
  };

  return (
    <div className="notices">
      <div className="notice-strip">
        {latest ? (
          <button className="notice-latest" onClick={() => go(latest._id, latest.link)}>
            <span className="notice-dot" aria-hidden="true" />
            <span className="notice-title">{latest.title}</span>
            <span className="muted small">{fmtTime(latest.at)}</span>
          </button>
        ) : (
          <span className="muted small notice-none">No new notifications</span>
        )}
        <button
          className="btn bell"
          aria-expanded={open}
          aria-label={`Notifications, ${data.unread} unread`}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
            <path d="M10 20a2 2 0 0 0 4 0" />
          </svg>
          {data.unread > 0 && <span className="badge">{data.unread}</span>}
        </button>
      </div>
      {open && (
        <div className="notice-list card" role="dialog" aria-label="Notifications">
          <div className="notice-head">
            <strong>Notifications</strong>
            {data.unread > 0 && (
              <button className="btn ghost" onClick={() => void markRead({})}>
                Mark all read
              </button>
            )}
          </div>
          {data.items.length === 0 ? (
            <div className="muted small notice-none">Nothing yet.</div>
          ) : (
            <ul>
              {data.items.map((n) => (
                <li key={n._id}>
                  <button className={n.read ? "notice-item" : "notice-item unread"} onClick={() => go(n._id, n.link)}>
                    <span>{n.title}</span>
                    <span className="muted small">{fmtTime(n.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
