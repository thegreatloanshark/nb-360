import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Empty, Pill, SOURCE_LABEL, fmtTime } from "../shared/ui";

type Source = "wallkit" | "nb360" | "createEngine" | "catalog" | "referrals" | "live" | "socials";
const FILTERS: Source[] = ["referrals", "wallkit", "catalog", "createEngine", "nb360"];

/** NB 360 shows every event. VH360 hides other VHs' referral events; the internal team can view as a VH. */
export function Feed({ app, seeAll }: { app: "nb360" | "vh360"; seeAll: boolean }) {
  const [source, setSource] = useState<Source | "">("");
  const [vhId, setVhId] = useState<Id<"people"> | "">("");
  const viewAs = app === "vh360" && seeAll;
  const vhs = useQuery(api.people.vhs, viewAs ? { app } : "skip");
  const rows = useQuery(api.events.feed, { app, source: source || undefined, vhId: vhId || undefined });

  return (
    <section className="stack">
      <div className="bar">
        <div>
          <h1>Feed</h1>
          <p className="muted">What is happening across the NB Hub apps, newest first.</p>
        </div>
        {viewAs && (
          <select value={vhId} onChange={(e) => setVhId(e.target.value as Id<"people"> | "")} aria-label="View as VH">
            <option value="">Everything</option>
            {vhs?.map((v) => (
              <option key={v._id} value={v._id}>
                As {v.name}
              </option>
            ))}
          </select>
        )}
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
