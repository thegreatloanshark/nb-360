import React, { useCallback, useEffect, useMemo, useState } from "react";
import ReactDOM from "react-dom/client";
import {
  ClerkProvider,
  SignInButton,
  UserButton,
  useAuth,
} from "@clerk/clerk-react";
import {
  Authenticated,
  AuthLoading,
  ConvexReactClient,
  Unauthenticated,
  useQuery,
} from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { api } from "../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import "./styles.css";
import { TopNotifications } from "./TopNotifications";
import { installInspectDeterrent } from "./deterrent";

// Every page of both apps goes through this module, so the deterrent covers them all.
installInspectDeterrent();

export type AppId = "nb360" | "vh360";
export type Me = Extract<
  FunctionReturnType<typeof api.people.me>,
  { access: true }
>;
export type TabDef = {
  id: string;
  label: string;
  show: boolean;
  render: () => React.ReactNode;
};

type Config = {
  app: AppId;
  name: string;
  /** Sign-in line and the no-access message. */
  who: string;
  /** Show the Wall Kit-style top notifications (NB 360). */
  notifications?: boolean;
  /** Where the other app lives, for the switch link. Leave out for a standalone app. */
  otherUrl?: string;
  otherName?: string;
  tabs: (me: Me) => TabDef[];
};

/**
 * Convex reads Clerk's ordinary session token: the Clerk app adds aud "convex", email and name
 * to it (Clerk → Sessions → Customize session token). So no "convex" JWT template is needed:
 * drop the template Convex asks for and pass the session token through.
 */
function useClerkSessionAuth() {
  const auth = useAuth();
  const getToken = useCallback(
    (opts?: { template?: string; skipCache?: boolean }) => auth.getToken({ skipCache: opts?.skipCache }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auth.getToken],
  );
  return useMemo(() => ({ ...auth, getToken }), [auth, getToken]);
}

/** Mount an app: Clerk sign-in, Convex, access check, and tabs. */
export function mount(cfg: Config) {
  const convex = new ConvexReactClient(
    import.meta.env.VITE_CONVEX_URL as string,
  );
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ClerkProvider
        publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string}
        afterSignOutUrl="/"
      >
        <ConvexProviderWithClerk client={convex} useAuth={useClerkSessionAuth}>
          <Shell {...cfg} />
        </ConvexProviderWithClerk>
      </ClerkProvider>
    </React.StrictMode>,
  );
}

function Shell(cfg: Config) {
  return (
    <>
      <AuthLoading>
        <Centered>Loading…</Centered>
      </AuthLoading>
      <Unauthenticated>
        <Centered>
          <h1>{cfg.name}</h1>
          <p className="muted">
            {cfg.who} Sign in with your NoBroker Workspace account.
          </p>
          <SignInButton mode="modal">
            <button className="btn primary">Sign in</button>
          </SignInButton>
        </Centered>
      </Unauthenticated>
      <Authenticated>
        <Signed {...cfg} />
      </Authenticated>
    </>
  );
}

function Signed(cfg: Config) {
  const me = useQuery(api.people.me, { app: cfg.app });
  // #tab or #tab:item (e.g. #tickets:<id> from a notification).
  const [tab, setTab] = useState(() => location.hash.slice(1).split(":")[0]);
  useEffect(() => {
    const onHash = () => setTab(location.hash.slice(1).split(":")[0]);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const choose = (id: string) => {
    setTab(id);
    history.replaceState(null, "", `#${id}`);
  };

  if (me === undefined) return <Centered>Loading…</Centered>;
  if (!me.signedIn) return null;
  if (!me.access) {
    return (
      <Centered>
        <h1>No access to {cfg.name}</h1>
        <p className="muted">
          {me.email} has not been given {cfg.name}. {cfg.who}
        </p>
        {cfg.otherUrl && (
          <p>
            <a href={cfg.otherUrl}>Open {cfg.otherName}</a>
          </p>
        )}
        <UserButton />
      </Centered>
    );
  }

  const visible = cfg.tabs(me).filter((t) => t.show);
  const current = visible.find((t) => t.id === tab) ?? visible[0];
  if (!current) {
    return (
      <Centered>
        <h1>Nothing to show yet</h1>
        <p className="muted">
          {me.person.name}, your role ({me.person.role.replace("_", " ")}) has
          nothing in {cfg.name}. {cfg.who}
        </p>
        <UserButton />
      </Centered>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <div>
          <div className="eyebrow">{cfg.name}</div>
          <div className="who">
            {me.person.name} ·{" "}
            <span className="muted">{me.person.role.replace("_", " ")}</span>
          </div>
        </div>
        <div className="top-right">
          {me.otherApp && cfg.otherUrl && (
            <a className="btn" href={cfg.otherUrl}>
              {cfg.otherName}
            </a>
          )}
          <UserButton />
        </div>
      </header>
      {cfg.notifications && <TopNotifications />}
      {visible.length > 1 && (
        <nav className="tabs" role="tablist">
          {visible.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={current.id === t.id}
              className={current.id === t.id ? "tab on" : "tab"}
              onClick={() => choose(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
      )}
      <main>{current.render()}</main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered">{children}</div>;
}
