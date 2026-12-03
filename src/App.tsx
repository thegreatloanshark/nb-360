import { useEffect, useState } from "react";
import { SignInButton, UserButton } from "@clerk/clerk-react";
import { Authenticated, AuthLoading, Unauthenticated, useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { Milestones } from "./screens/Milestones";
import { Payouts } from "./screens/Payouts";
import { Templates } from "./screens/Templates";
import { Outbox } from "./screens/Outbox";
import { Feed } from "./screens/Feed";

type Tab = "milestones" | "feed" | "payouts" | "templates" | "outbox";

export function App() {
  return (
    <>
      <AuthLoading>
        <Centered>Loading…</Centered>
      </AuthLoading>
      <Unauthenticated>
        <Centered>
          <h1>NB 360</h1>
          <p className="muted">Sign in with your NoBroker Workspace account.</p>
          <SignInButton mode="modal">
            <button className="btn primary">Sign in</button>
          </SignInButton>
        </Centered>
      </Unauthenticated>
      <Authenticated>
        <Signed />
      </Authenticated>
    </>
  );
}

function Signed() {
  const me = useQuery(api.people.me);
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || "milestones");
  useEffect(() => {
    history.replaceState(null, "", `#${tab}`);
  }, [tab]);

  if (me === undefined) return <Centered>Loading…</Centered>;
  if (!me.signedIn) return null;
  if (!me.access) {
    return (
      <Centered>
        <h1>No access to NB 360</h1>
        <p className="muted">
          {me.email} has not been given NB 360. Ask the NB Loans internal team to add you.
        </p>
        <UserButton />
      </Centered>
    );
  }

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "milestones", label: me.can.seeAll ? "Referral milestones" : "My milestones", show: true },
    { id: "feed", label: "Feed", show: true },
    { id: "payouts", label: "Payout approvals", show: me.can.approvePayouts },
    { id: "templates", label: "Email templates", show: me.can.editTemplates || me.can.approveTemplates || me.can.seeAll },
    { id: "outbox", label: "Outbox", show: me.can.editTemplates || me.can.approveTemplates || me.can.seeAll },
  ];
  const visible = tabs.filter((t) => t.show);
  const current = visible.some((t) => t.id === tab) ? tab : "milestones";

  return (
    <div className="app">
      <header className="top">
        <div>
          <div className="eyebrow">NB 360</div>
          <div className="who">
            {me.person.name} · <span className="muted">{me.person.role.replace("_", " ")}</span>
          </div>
        </div>
        <UserButton />
      </header>
      <nav className="tabs" role="tablist">
        {visible.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={current === t.id}
            className={current === t.id ? "tab on" : "tab"}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <main>
        {current === "milestones" && <Milestones seeAll={me.can.seeAll} />}
        {current === "feed" && <Feed />}
        {current === "payouts" && <Payouts />}
        {current === "templates" && <Templates canEdit={me.can.editTemplates} canApprove={me.can.approveTemplates} />}
        {current === "outbox" && <Outbox canRetry={me.can.editTemplates || me.can.seeAll} />}
      </main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="centered">{children}</div>;
}
