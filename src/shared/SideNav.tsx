import React, { useEffect, useState } from "react";

/**
 * NB 360's sidebar (the same UI kit as NB Live): brand on top, the menu in
 * the middle (it scrolls on its own when it's long), and the account and
 * Settings pinned at the bottom, like ChatGPT. On phones it folds into a menu
 * button at the top.
 */
export type NavItem = {
  id: string;
  label: string;
  icon: string;
  active?: boolean;
  onSelect?: () => void;
  /** A link out (another NB app): opens in a new tab with ↗. */
  href?: string;
  badge?: number | string;
};

export const ICONS = {
  tickets: "M22 10V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v4a2 2 0 0 1 0 4v4a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-4a2 2 0 0 1 0-4Z",
  branding: "M12 3a9 9 0 0 0 0 18 1.5 1.5 0 0 0 1.1-2.5 1.5 1.5 0 0 1 1.1-2.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8Zm-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z",
  incidents: "M1 21h22L12 2 1 21Zm12-3h-2v-2h2v2Zm0-4h-2v-4h2v4Z",
  registers: "M3 5h2v2H3V5Zm4 0h14v2H7V5ZM3 11h2v2H3v-2Zm4 0h14v2H7v-2Zm-4 6h2v2H3v-2Zm4 0h14v2H7v-2Z",
  banks: "M4 10v7h3v-7H4Zm6 0v7h3v-7h-3ZM2 22h19v-3H2v3Zm14-12v7h3v-7h-3ZM11.5 1 2 6v2h19V6l-9.5-5Z",
  collections: "M19 14V6a2 2 0 0 0-2-2H3a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2Zm-9-1a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm13-6v11a2 2 0 0 1-2 2H4v-2h17V7h2Z",
  finance: "M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 4-8 5-8-5V6l8 5 8-5v2Z",
  routing: "M14 4l2.3 2.3-2.9 2.9 1.4 1.4 2.9-2.9L20 10V4h-6ZM10 4H4v6l2.3-2.3 4.7 4.7V20h2v-8.4L7.7 6.3 10 4Z",
  reports: "M5 9.2h3V19H5V9.2ZM10.6 5h2.8v14h-2.8V5Zm5.6 8H19v6h-2.8v-6Z",
  people: "M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13Zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5Z",
  settings: "M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54a7 7 0 0 0-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.67 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96a7 7 0 0 0 1.63.94l.36 2.54a.5.5 0 0 0 .49.42h3.84a.5.5 0 0 0 .49-.42l.36-2.54a7 7 0 0 0 1.63-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 15.5 12 3.5 3.5 0 0 1 12 15.5Z",
  audit: "M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3Zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8Z",
  live: "M15 8v8H5V8h10m1-2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4V7a1 1 0 0 0-1-1Z",
  out: "M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3h-7ZM19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7Z",
  apps: "M4 8h4V4H4v4Zm6 12h4v-4h-4v4Zm-6 0h4v-4H4v4Zm0-6h4v-4H4v4Zm6 0h4v-4h-4v4Zm6-10v4h4V4h-4Zm-6 4h4V4h-4v4Zm6 6h4v-4h-4v4Zm0 6h4v-4h-4v4Z",
  queries: "M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2Z",
  raise: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2Z",
  link: "M3.9 12a3.1 3.1 0 0 1 3.1-3.1h4V7H7a5 5 0 0 0 0 10h4v-1.9H7A3.1 3.1 0 0 1 3.9 12ZM8 13h8v-2H8v2Zm9-6h-4v1.9h4a3.1 3.1 0 0 1 0 6.2h-4V17h4a5 5 0 0 0 0-10Z",
  creatives: "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2ZM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5Z",
  home: "M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z",
  menu: "M3 6h18v2H3V6Zm0 5h18v2H3v-2Zm0 5h18v2H3v-2Z",
} as const;

export function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="side-icon">
      <path d={d} />
    </svg>
  );
}

function Item({ item, onDone }: { item: NavItem; onDone: () => void }) {
  const inner = (
    <>
      <Icon d={item.icon} />
      <span className="side-label">{item.label}</span>
      {item.badge ? <span className="side-badge">{item.badge}</span> : null}
      {item.href && <span className="side-out" aria-hidden="true">↗</span>}
    </>
  );
  return item.href ? (
    <a className="side-item" href={item.href} target="_blank" rel="noopener noreferrer" onClick={onDone}>
      {inner}
    </a>
  ) : (
    <button
      type="button"
      className={"side-item" + (item.active ? " on" : "")}
      aria-current={item.active ? "page" : undefined}
      onClick={() => {
        item.onSelect?.();
        onDone();
      }}
    >
      {inner}
    </button>
  );
}

export function SideNav({
  brand,
  items,
  footer,
  footerItems = [],
}: {
  /** e.g. "NB 360" or "VH360". */
  brand: string;
  items: NavItem[];
  /** Pinned at the bottom under footerItems: the account button. */
  footer?: React.ReactNode;
  /** Pinned at the bottom above the account: Settings and the like. */
  footerItems?: NavItem[];
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    document.body.classList.toggle("side-open", open);
    return () => document.body.classList.remove("side-open");
  }, [open]);
  const close = () => setOpen(false);
  return (
    <>
      <div className="side-mobilebar">
        <button type="button" className="side-burger" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon d={ICONS.menu} />
        </button>
        <span className="side-brand-text">{brand}</span>
      </div>
      {open && <div className="side-scrim" onClick={close} />}
      <aside className={"side" + (open ? " open" : "")} aria-label="Main menu">
        <div className="side-brand">
          <span className="side-logo" aria-hidden="true">
            360
          </span>
          <span>
            <strong>{brand}</strong>
            <small>NoBroker Loans</small>
          </span>
        </div>
        <nav className="side-nav">
          {items.map((i) => (
            <Item key={i.id} item={i} onDone={close} />
          ))}
        </nav>
        <div className="side-foot">
          {footerItems.map((i) => (
            <Item key={i.id} item={i} onDone={close} />
          ))}
          {footer}
        </div>
      </aside>
    </>
  );
}
