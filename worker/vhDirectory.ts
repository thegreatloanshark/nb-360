/**
 * POST /directory/vh-sync — the NB360 sheet's Apps Script (NB360_VH_Push.gs) sends the valid rows of its VH360
 * tab here every 5 minutes. Header: Authorization: Bearer <DIRECTORY_SECRET>.
 * Body: {capturedAt, rows: [{name, mobile, email, role}]}, role "VH" | "Team" | "Super Admin" | "" (blank = no access).
 * VHs are identified by email: vhs.dsa_code holds a key made from the email (vhKey), so a VH whose email changes
 * becomes a new VH. VHs missing from the list lose access; each VH keeps the same random help-link code for good.
 * Replies {ok, count, added, updated, deactivated}.
 */
import { type Env, UserError } from "./api";

type InRow = { name: string; mobile: string; email: string; dsaCode: string; role: "vh" | "team" | "super_admin" };
const ROLE: Record<string, InRow["role"] | null> = { VH: "vh", Team: "team", "Super Admin": "super_admin", "": null };
const SLUG = "abcdefghjkmnpqrstuvwxyz23456789"; // easy to read off a poster

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** A VH's key, from their email: "VH" + the first 12 hex digits of its SHA-256, upper case. */
export async function vhKey(email: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase())));
  return "VH" + [...d.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function newSlug() {
  return [...crypto.getRandomValues(new Uint8Array(10))].map((b) => SLUG[b % SLUG.length]).join("");
}

async function parse(body: unknown): Promise<{ capturedAt: number; rows: InRow[] }> {
  const b = body as { capturedAt?: unknown; rows?: unknown };
  if (typeof b?.capturedAt !== "number" || !Array.isArray(b.rows)) throw new UserError("Send capturedAt and rows.");
  if (b.rows.length > 1000) throw new UserError("At most 1000 rows.");
  const emails = new Set<string>();
  const rows: InRow[] = [];
  for (const [i, r] of (b.rows as Record<string, unknown>[]).entries()) {
    const name = String(r?.name ?? "").trim().slice(0, 120);
    const mobile = String(r?.mobile ?? "").trim();
    const email = String(r?.email ?? "").trim().toLowerCase();
    const role = ROLE[String(r?.role ?? "").trim()];
    if (role === undefined) throw new UserError(`Row ${i + 1}: role must be VH, Team, Super Admin or blank.`);
    if (!name || !/^\d{10}$/.test(mobile) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new UserError(`Row ${i + 1}: needs a name, 10-digit mobile and email.`);
    if (emails.has(email)) throw new UserError(`Row ${i + 1}: ${email} appears twice.`);
    emails.add(email);
    if (role) rows.push({ name, mobile, email, dsaCode: await vhKey(email), role });
  }
  return { capturedAt: b.capturedAt, rows };
}

export async function vhDirectorySync(req: Request, env: Env, refuse: (req: Request, env: Env) => Promise<Response | null>) {
  const no = await refuse(req, env);
  if (no) return no;
  let snap: { capturedAt: number; rows: InRow[] };
  try {
    snap = await parse(await req.json());
  } catch (e) {
    return json({ ok: false, error: e instanceof UserError ? e.message : "invalid_json" }, 400);
  }
  const last = await env.DB.prepare("SELECT value FROM sync_state WHERE key = 'vh_directory'").first<{ value: number }>();
  if (last && snap.capturedAt < last.value) return json({ ok: false, error: "stale_snapshot" }, 409);

  const now = Date.now();
  const existing = new Map(
    (await env.DB.prepare("SELECT dsa_code, email, active, clerk_user_id FROM vhs").all<{ dsa_code: string; email: string; active: number; clerk_user_id: string | null }>()).results.map(
      (v) => [v.dsa_code, v],
    ),
  );
  const stmts: D1PreparedStatement[] = [];
  let added = 0, updated = 0, deactivated = 0;
  const seen = new Set<string>();
  for (const r of snap.rows) {
    seen.add(r.dsaCode);
    const v = existing.get(r.dsaCode);
    if (!v) {
      added++;
      stmts.push(
        env.DB.prepare("INSERT INTO vhs (dsa_code, name, email, mobile, role, active, slug, synced_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)").bind(
          r.dsaCode, r.name, r.email, r.mobile, r.role, newSlug(), now,
        ),
      );
    } else {
      updated++;
      // A new email means a different person may sign in: forget the old Clerk link.
      stmts.push(
        env.DB.prepare(
          `UPDATE vhs SET name = ?, email = ?, mobile = ?, role = ?, active = 1, synced_at = ?${v.email !== r.email ? ", clerk_user_id = NULL" : ""} WHERE dsa_code = ?`,
        ).bind(r.name, r.email, r.mobile, r.role, now, r.dsaCode),
      );
    }
  }
  for (const v of existing.values()) {
    if (!seen.has(v.dsa_code) && v.active) {
      deactivated++;
      stmts.push(env.DB.prepare("UPDATE vhs SET active = 0, synced_at = ? WHERE dsa_code = ?").bind(now, v.dsa_code));
    }
  }
  stmts.push(
    env.DB.prepare("INSERT INTO sync_state (key, value) VALUES ('vh_directory', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(snap.capturedAt),
  );
  await env.DB.batch(stmts);
  return json({ ok: true, count: snap.rows.length, added, updated, deactivated });
}
