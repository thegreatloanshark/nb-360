import { ConvexError } from "convex/values";

export const STAGE_LABEL: Record<string, string> = {
  leads_100: "100 leads",
  onboarded: "Onboarded",
  business: "First business",
  paid_out: "Paid out",
};

export const SOURCE_LABEL: Record<string, string> = {
  wallkit: "Wall Kit",
  nb360: "NB 360",
  createEngine: "CreateE",
  catalog: "Catalog",
  referrals: "Referrals",
  live: "NB Live",
  socials: "Socials",
};

export const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** A deadline: date and time, India time (e.g. 23 Dec 2026, 6:00 pm). */
export const fmtDeadline = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
export const rupees = (n?: number) => (n == null ? "" : `₹${n.toLocaleString("en-IN")}`);

export function errText(e: unknown) {
  if (e instanceof ConvexError) return String(e.data);
  return e instanceof Error ? e.message : String(e);
}

export function Pill({ tone, children }: { tone: "ok" | "wait" | "bad" | "plain" | "p0"; children: React.ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function EmailState({ status, error }: { status: string | null; error?: string | null }) {
  if (status === "sent") return <Pill tone="ok">Emailed</Pill>;
  if (status === "failed") return <Pill tone="bad">Email failed</Pill>;
  if (status === "queued")
    return (
      <span title={error ?? ""}>
        <Pill tone="wait">Email queued</Pill>
      </span>
    );
  return <Pill tone="plain">No email</Pill>;
}

/** A person's photo, or their initials when they have none. */
export function Avatar({ name, url, size = 22 }: { name: string; url?: string | null; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  return url ? (
    <img className="avatar" src={url} alt="" style={style} />
  ) : (
    <span className="avatar initials" style={style} aria-hidden="true">
      {initials || "?"}
    </span>
  );
}
