import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { ClerkProvider, Show, SignIn, SignUp, useAuth, useClerk } from "@clerk/react";
import "../../src/shared/styles.css";
import { installInspectDeterrent } from "../../src/shared/deterrent";
import { api, setTokenGetter, setViewingAs, useQuery } from "../../src/nb360/data";
import { TopNotifications } from "../../src/nb360/TopNotifications";
import { People } from "../../src/nb360/People";
import { AuditLog, SettingsScreen } from "../../src/nb360/Admin";
import { RoutingScreen } from "../../src/nb360/Routing";
import { Profile } from "../../src/nb360/Profile";
import { Avatar } from "../../src/shared/ui";
import { ICONS, Icon, SideNav, type NavItem } from "../../src/shared/SideNav";
import { Tickets } from "../../src/screens/Tickets";
import { ReportsScreen } from "../../src/nb360/Reports";
import { BrandingScreen, FinanceScreen } from "../../src/nb360/Branding";
import { BanksScreen, CollectionsScreen } from "../../src/nb360/Banks";
import { IncidentsScreen, RegistersScreen } from "../../src/nb360/Registers";
import { DEMO, withDemoBar } from "../../src/shared/demo";

/**
 * NB 360: a standalone app on Cloudflare, independent of the NB Hub. For now it is only the query
 * ticketing system between CRM, Payouts, Banking Alliance and Collections. Sign-in is Clerk (the
 * "NB360" app): invite-only, email and password (no codes), 30-day sessions. Notifications are in-app only.
 */
installInspectDeterrent();

const WHO = "NB 360 is for CRM, Payouts, Banking Alliance and Collections.";

/** Clerk's session token goes with every API call. */
function TokenBridge({ children }: { children: React.ReactNode }) {
  const { getToken, isLoaded } = useAuth();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!isLoaded) return;
    setTokenGetter(() => getToken());
    setReady(true);
  }, [getToken, isLoaded]);
  return ready ? <>{children}</> : <Centered>Loading…</Centered>;
}

function SignOut() {
  const { signOut } = useClerk();
  return (
    <button className="btn" onClick={() => void signOut({ redirectUrl: "/" })}>
      Sign out
    </button>
  );
}

function GoHome() {
  useEffect(() => location.replace("/"), []);
  return <Centered>Loading…</Centered>;
}

function Root() {
  // An invitation email lands on /sign-up; Clerk reads the invite from the link.
  if (location.pathname.startsWith("/sign-up")) {
    return (
      <>
        <Show when="signed-out">
          <Centered>
            <SignUp routing="path" path="/sign-up" signInUrl="/" forceRedirectUrl="/" />
          </Centered>
        </Show>
        <Show when="signed-in">
          <GoHome />
        </Show>
      </>
    );
  }
  return (
    <>
      <Show when="signed-out">
        <Centered>
          <h1>NB 360</h1>
          <p className="muted">
            {WHO} Sign in with the email you were invited with and your password.
          </p>
          <SignIn routing="hash" withSignUp={false} forceRedirectUrl="/" />
          <p className="muted small">Activity in NB 360 is recorded for quality and audit.</p>
        </Centered>
      </Show>
      <Show when="signed-in">
        <TokenBridge>
          <App />
        </TokenBridge>
      </Show>
    </>
  );
}

/**
 * Everyone gets Tickets, Branding and Banks. Incidents, Registers and Collections follow the access map in
 * src/nb360/access.ts (the Branding team doesn't get them; CRM doesn't get Collections). Payouts gets Finance emails,
 * team admins Routing, admins and oversight Reports; super admins also get People and Settings; the Audit log is for
 * its one named reader.
 */
const PAGES = ["tickets", "branding", "incidents", "registers", "banks", "collections", "finance", "routing", "reports", "people", "settings", "audit"] as const;
type Page = (typeof PAGES)[number];
const PAGE_LABEL: Record<Page, string> = { tickets: "Tickets", branding: "Branding", finance: "Finance emails", incidents: "Incidents", registers: "Registers", banks: "Banks", collections: "Collections", routing: "Routing", reports: "Reports", people: "People", settings: "Settings", audit: "Audit log" };
const pageOf = (): Page => (PAGES as readonly string[]).find((p) => p !== "tickets" && (location.hash === `#${p}` || location.hash.startsWith(`#${p}:`))) as Page | undefined ?? "tickets";

function App() {
  const me = useQuery(api.people.me);
  const [profileOpen, setProfileOpen] = useState(false);
  const [page, setPage] = useState<Page>(pageOf);
  useEffect(() => {
    const onHash = () => setPage(pageOf());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (me === undefined) return <Centered>Loading…</Centered>;
  if (!me.access) {
    return (
      <Centered>
        <h1>No access to NB 360</h1>
        <p className="muted">
          {me.email} has not been given NB 360. {WHO}
        </p>
        <SignOut />
      </Centered>
    );
  }
  if (!me.ticketTeams.length && !me.can.seeAll) {
    return (
      <Centered>
        <h1>Nothing to show yet</h1>
        <p className="muted">
          {me.person.name}, your role ({me.person.role.replace("_", " ")}) has nothing in NB 360. {WHO}
        </p>
        {me.viewingAs ? (
          <button className="btn" onClick={() => setViewingAs(null)}>
            Stop viewing as {me.person.name}
          </button>
        ) : (
          <SignOut />
        )}
      </Centered>
    );
  }
  const allowed: Page[] = PAGES.filter(
    (p) =>
      p === "tickets" ||
      p === "branding" ||
      p === "banks" ||
      (p === "incidents"
        ? me.can.incidents
        : p === "registers"
          ? me.can.registers
          : p === "collections"
            ? me.can.tracker
            : p === "finance"
              ? me.can.finance
              : p === "routing"
                ? me.adminTeams.length > 0
                : p === "reports"
                  ? me.can.reports
                  : p === "audit"
                    ? me.can.audit
                    : me.can.superAdmin),
  );
  const shown: Page = allowed.includes(page) ? page : "tickets";
  const hidden = page !== shown;
  const ICON_OF: Record<Page, string> = {
    tickets: ICONS.tickets, branding: ICONS.branding, incidents: ICONS.incidents, registers: ICONS.registers,
    banks: ICONS.banks, collections: ICONS.collections, finance: ICONS.finance, routing: ICONS.routing,
    reports: ICONS.reports, people: ICONS.people, settings: ICONS.settings, audit: ICONS.audit,
  };
  const go = (id: Page) => () => (location.hash = id);
  // Settings sits with the account at the bottom of the sidebar; everything else is the menu.
  const menu: NavItem[] = allowed
    .filter((id) => id !== "settings")
    .map((id) => ({ id, label: PAGE_LABEL[id], icon: ICON_OF[id], active: shown === id, onSelect: go(id) }));
  if (me.can.createve) menu.push({ id: "createve", label: "CreateVE", icon: ICONS.branding, href: "https://createve.nbloans.workers.dev" });
  // NB Live (live calls) at nb360…/live: Super Admins and team Admins host and co-host there.
  if (me.can.superAdmin || me.adminTeams.length > 0) menu.push({ id: "live", label: "NB Live", icon: ICONS.live, href: "/live/host" });
  const pinned: NavItem[] = allowed.includes("settings")
    ? [{ id: "settings", label: "Settings", icon: ICONS.settings, active: shown === "settings", onSelect: go("settings") }]
    : [];
  return (
    <div className="app has-side">
      <SideNav
        brand="NB 360"
        items={menu}
        footerItems={pinned}
        footer={
          <>
            {me.apps.length > 0 && <YourApps apps={me.apps} />}
            {/* The profile window: name, photo, stats, recent tickets, password, sign out. */}
            <button className="me-btn" onClick={() => setProfileOpen(true)} aria-haspopup="dialog" title="Your profile">
              <Avatar name={me.person.name} url={me.person.imageUrl} size={32} />
              <span>
                <span className="who">{me.person.name}</span>
                <br />
                <span className="muted small">{me.can.superAdmin ? "super admin" : me.person.role.replace("_", " ")}</span>
              </span>
            </button>
          </>
        }
      />
      <div className="main-col">
      {me.viewingAs && (
        <div className="viewas-bar" role="status">
          <span>
            Viewing as <strong>{me.person.name}</strong> ({me.person.role.replace("_", " ")}), read-only. Nothing you click here changes anything.
          </span>
          <button className="btn small" onClick={() => setViewingAs(null)}>
            Stop viewing as {me.person.name.split(" ")[0]}
          </button>
        </div>
      )}
      <TopNotifications />
      {hidden && <div className="note">That part of NB 360 isn't for your team, so you're on Tickets. Ask a super admin if you need it.</div>}
      <main>
        {shown === "routing" ? (
          <RoutingScreen first={me.adminTeams[0]} />
        ) : shown === "branding" ? (
          <BrandingScreen />
        ) : shown === "finance" ? (
          <FinanceScreen />
        ) : shown === "incidents" ? (
          <IncidentsScreen />
        ) : shown === "registers" ? (
          <RegistersScreen />
        ) : shown === "banks" ? (
          <BanksScreen />
        ) : shown === "collections" ? (
          <CollectionsScreen />
        ) : shown === "reports" ? (
          <ReportsScreen />
        ) : shown === "people" ? (
          <People />
        ) : shown === "settings" ? (
          <SettingsScreen />
        ) : shown === "audit" ? (
          <AuditLog />
        ) : (
          <Tickets teams={me.ticketTeams} seeAll={me.can.seeAll} cityScoped={me.cityScoped} />
        )}
      </main>
      </div>
      {profileOpen && <Profile onClose={() => setProfileOpen(false)} />}
    </div>
  );
}

/** The other NB apps this person uses (it replaces the NB Hub launcher). */
function YourApps({ apps }: { apps: { id: string; name: string; tagline: string; url: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="apps-menu">
      <button className="side-item" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon d={ICONS.apps} />
        <span className="side-label">Your apps</span>
        <span className="side-out" aria-hidden="true">{open ? "▾" : "▴"}</span>
      </button>
      {open && (
        <div className="apps-pop" role="menu" onMouseLeave={() => setOpen(false)}>
          {apps.map((a) => (
            <a key={a.id} role="menuitem" href={a.url} target="_blank" rel="noreferrer noopener" onClick={() => setOpen(false)}>
              <strong>{a.name}</strong>
              <span className="muted small">{a.tagline}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered">{children}</div>;
}

/** Shows a failed read instead of a blank page. */
class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Centered>
        <h1>Couldn't load NB 360</h1>
        <p className="muted">{this.state.error.message}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Reload
        </button>
      </Centered>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Boundary>
      <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string} afterSignOutUrl="/">
        {/* The demo build skips sign-in: the demo bar picks who you are. */}
        {DEMO ? withDemoBar(<App />) : <Root />}
      </ClerkProvider>
    </Boundary>
  </React.StrictMode>,
);
