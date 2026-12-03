import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Empty, Pill, SOURCE_LABEL, fmtTime } from "../ui";

type Source = "wallkit" | "nb360" | "createEngine" | "catalog" | "referrals" | "live" | "socials";
const FILTERS: Source[] = ["referrals", "wallkit", "catalog", "createEngine", "nb360"];

export function Feed() {
  const [source, setSource] = useState<Source | "">("");
  const rows = useQuery(api.events.feed, { source: source || undefined });

  return (
    <section className="stack">
      <div>
        <h1>Feed</h1>
        <p className="muted">What is happening across the NB Hub apps, newest first.</p>
      </div>
      <div className="chips" role="group" aria-label="Filter by source">
        <button className={source === "" ? "chip on" : "chip"} onClick={() => setSource("")}>
          All
        </button>
        {FILTERS.map((s) => (
          <button key={s} className={source === s ? "chip on" : "chip"} onClick={() => setSource(s)}>
            {SOURCE_LABEL[s]}
          </button>
        ))}
      </div>
      {rows === undefined ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>No updates yet.</Empty>
      ) : (
        <ul className="feed card">
          {rows.map((e) => (
            <li key={e._id}>
              <div className="feed-meta">
                <Pill tone="plain">{SOURCE_LABEL[e.sourceApp] ?? e.sourceApp}</Pill>
                {e.priority === "P0" && <Pill tone="p0">P0</Pill>}
                <span className="muted small">{fmtTime(e._creationTime)}</span>
              </div>
              <div>{e.summary}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
