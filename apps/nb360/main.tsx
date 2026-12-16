import React from "react";
import ReactDOM from "react-dom/client";
import "../../src/shared/styles.css";
import { installInspectDeterrent } from "../../src/shared/deterrent";
import { api, useQuery } from "../../src/nb360/data";
import { TopNotifications } from "../../src/nb360/TopNotifications";
import { Tickets } from "../../src/screens/Tickets";

/**
 * NB 360: a standalone app on Cloudflare, independent of the NB Hub. For now it is only the query
 * ticketing system between CRM, Payouts, Banking Alliance and Collections. Cloudflare Access signs
 * people in (a one-time code to their email) before the page loads, so there is no sign-in screen.
 */
installInspectDeterrent();

const WHO = "NB 360 is for CRM, Payouts, Banking Alliance and Collections.";
const SIGN_OUT = "/cdn-cgi/access/logout";

function App() {
  const me = useQuery(api.people.me);
  if (me === undefined) return <Centered>Loading…</Centered>;
  if (!me.access) {
    return (
      <Centered>
        <h1>No access to NB 360</h1>
        <p className="muted">
          {me.email} has not been given NB 360. {WHO}
        </p>
        <a className="btn" href={SIGN_OUT}>
          Sign out
        </a>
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
        <a className="btn" href={SIGN_OUT}>
          Sign out
        </a>
      </Centered>
    );
  }
  return (
    <div className="app">
      <header className="top">
        <div>
          <div className="eyebrow">NB 360</div>
          <div className="who">
            {me.person.name} ·{" "}
            <span className="muted">{me.can.superAdmin ? "super admin" : me.person.role.replace("_", " ")}</span>
          </div>
        </div>
        <div className="top-right">
          <span className="muted small">{me.person.email}</span>
          <a className="btn" href={SIGN_OUT}>
            Sign out
          </a>
        </div>
      </header>
      <TopNotifications />
      <main>
        <Tickets teams={me.ticketTeams} seeAll={me.can.seeAll} />
      </main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered">{children}</div>;
}

/** Shows a failed read (e.g. an expired sign-in) instead of a blank page. */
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
      <App />
    </Boundary>
  </React.StrictMode>,
);
