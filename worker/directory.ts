/**
 * POST /directory/sync — the NB360 Google Sheet's Apps Script sends the whole directory here every
 * 5 minutes. Header: Authorization: Bearer <DIRECTORY_SECRET>. Body: {capturedAt, users: [{name, email,
 * department, adminOf, superAdmin}]}. The sheet is the source of truth: people in it are added or updated,
 * active people missing from it lose access (the super admin never does), and anyone new gets their one
 * Clerk invite. Replies {ok, count, added, updated, deactivated, invited}.
 */
import { type Env, UserError, sendInvite, INVITE_DAYS } from "./api";

export const DEPARTMENTS = ["crm", "banking_alliance", "collections", "payouts", "branding", "program_management", "bfa"];
const OWNER = "shivankur.ghosh@nobroker.in";
const MAX_INVITES_PER_RUN = 20;

type InUser = { name: string; email: string; department: string; adminOf: string[]; superAdmin: boolean };
type Row = { id: string; email: string; role: string; active: number; super_admin: number; joined_at: number | null; invited_at: number | null };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function sameSecret(a: string, b: string) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

function parse(body: unknown): { capturedAt: number; users: InUser[] } {
  const b = body as { capturedAt?: unknown; users?: unknown };
  if (typeof b?.capturedAt !== "number" || !Array.isArray(b.users)) throw new UserError("Send capturedAt and users.");
  const seen = new Set<string>();
  const users = b.users.map((u: Record<string, unknown>, i: number) => {
    const name = typeof u?.name === "string" ? u.name.trim().slice(0, 80) : "";
    const email = typeof u?.email === "string" ? u.email.trim().toLowerCase() : "";
    const department = typeof u?.department === "string" ? u.department : "";
    const adminOf = Array.isArray(u?.adminOf) ? (u.adminOf as unknown[]).filter((x): x is string => typeof x === "string") : [];
    if (!name || !/^[a-z0-9._+-]+@nobroker\.in$/.test(email)) throw new UserError(`User ${i + 1}: needs a name and an @nobroker.in email.`);
    if (seen.has(email)) throw new UserError(`${email} appears twice.`);
    seen.add(email);
    if (department && !DEPARTMENTS.includes(department)) throw new UserError(`${email}: unknown department ${department}.`);
    if (adminOf.some((x) => !DEPARTMENTS.includes(x))) throw new UserError(`${email}: unknown vertical in admin list.`);
    if (u?.superAdmin === true && email !== OWNER) throw new UserError(`${email} can't be super admin.`);
    if (!department && !adminOf.length && u?.superAdmin !== true) throw new UserError(`${email}: needs a department or an admin role.`);
    return { name, email, department, adminOf: [...new Set(adminOf)].sort(), superAdmin: u?.superAdmin === true };
  });
  if (!users.some((u) => u.superAdmin)) throw new UserError("The snapshot has no super admin row.");
  return { capturedAt: b.capturedAt, users };
}

export async function directorySync(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, error: "Not found." }, 404);
  if (!env.DIRECTORY_SECRET || env.DIRECTORY_SECRET.length < 32) return json({ ok: false, error: "not_configured" }, 503);
  if (!(await sameSecret(req.headers.get("authorization") ?? "", `Bearer ${env.DIRECTORY_SECRET}`)))
    return json({ ok: false, error: "unauthorized" }, 401);

  let snap: { capturedAt: number; users: InUser[] };
  try {
    snap = parse(await req.json());
  } catch (e) {
    return json({ ok: false, error: e instanceof UserError ? e.message : "invalid_json" }, 400);
  }

  const last = await env.DB.prepare("SELECT value FROM sync_state WHERE key = 'directory'").first<{ value: number }>();
  if (last && snap.capturedAt < last.value) return json({ ok: false, error: "stale_snapshot" }, 409);

  const now = Date.now();
  const existing = new Map(
    (await env.DB.prepare("SELECT id, email, role, active, super_admin, joined_at, invited_at FROM people").all<Row>()).results.map((r) => [r.email, r]),
  );
  const stmts: D1PreparedStatement[] = [];
  let added = 0, updated = 0, deactivated = 0;
  const inSheet = new Set<string>();

  for (const u of snap.users) {
    inSheet.add(u.email);
    const p = existing.get(u.email);
    const adminOf = JSON.stringify(u.adminOf);
    if (!p) {
      added++;
      const role = u.department || (u.superAdmin ? "branding" : "staff");
      stmts.push(
        env.DB.prepare(
          "INSERT INTO people (id, name, email, role, active, super_admin, created_at, admin_of, directory_synced_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)",
        ).bind(crypto.randomUUID(), u.name, u.email, role, u.superAdmin ? 1 : 0, now, adminOf, now),
      );
    } else {
      updated++;
      // Someone who has joined may have changed their own name in the profile window: keep it.
      stmts.push(
        env.DB.prepare(
          `UPDATE people SET role = ?, admin_of = ?, active = 1, super_admin = ?, directory_synced_at = ?${p.joined_at ? "" : ", name = ?"} WHERE id = ?`,
        ).bind(...[u.department || p.role, adminOf, u.superAdmin || p.super_admin ? 1 : 0, now, ...(p.joined_at ? [] : [u.name]), p.id]),
      );
    }
  }
  for (const p of existing.values()) {
    if (!inSheet.has(p.email) && p.active && !p.super_admin) {
      deactivated++;
      stmts.push(env.DB.prepare("UPDATE people SET active = 0, directory_synced_at = ? WHERE id = ?").bind(now, p.id));
    }
  }
  stmts.push(
    env.DB.prepare("INSERT INTO sync_state (key, value) VALUES ('directory', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(snap.capturedAt),
  );
  await env.DB.batch(stmts);

  // One Clerk invite for each active person who has neither joined nor been invited.
  let invited = 0;
  const inviteNote: string[] = [];
  if (env.CLERK_SECRET_KEY) {
    const todo = (
      await env.DB.prepare("SELECT id, email FROM people WHERE active = 1 AND joined_at IS NULL AND invited_at IS NULL LIMIT ?")
        .bind(MAX_INVITES_PER_RUN)
        .all<{ id: string; email: string }>()
    ).results;
    for (const p of todo) {
      try {
        const invitationId = await sendInvite(env, p.email);
        await env.DB.prepare("UPDATE people SET invited_at = ?, invite_expires_at = ?, clerk_invitation_id = ? WHERE id = ?")
          .bind(now, now + INVITE_DAYS * 86_400_000, invitationId, p.id)
          .run();
        invited++;
      } catch (e) {
        if (e instanceof UserError && e.message.includes("already has an account")) {
          await env.DB.prepare("UPDATE people SET invited_at = ? WHERE id = ?").bind(now, p.id).run();
        } else inviteNote.push(`${p.email}: ${(e as Error).message}`);
      }
    }
  } else inviteNote.push("CLERK_SECRET_KEY is not set, so no invites were sent.");

  return json({ ok: true, count: snap.users.length, added, updated, deactivated, invited, inviteNote });
}
