/**
 * POST /directory/sync — the NB360 Google Sheet's Apps Script sends the whole directory here every
 * 5 minutes. Header: Authorization: Bearer <DIRECTORY_SECRET>. Body: {capturedAt, users: [{name, email,
 * department, adminOf, superAdmin}]}. The sheet is the source of truth: people in it are added or updated,
 * active people missing from it lose access (the owner never does), and anyone new gets their one
 * Clerk invite. Replies {ok, count, added, updated, deactivated, invited}.
 */
import { incidentNo, registersForSheet } from "./registers";
import { trackerForSheet } from "./banks";
import { brandingForSheet } from "./branding";
import { type Env, UserError, sendInvite, INVITE_DAYS } from "./api";
import { audit } from "./settings";
import { PARTNER_CRM_LABEL, TEAM_LABEL, categoryLabel, categoryOf, ticketName, type TicketTeam } from "../src/nb360/ticketRules";

export const DEPARTMENTS = ["crm", "banking_alliance", "collections", "payouts", "branding", "program_management", "bfa", "city_ops"];
const OWNER = "shivankur.ghosh@nobroker.in";
const MAX_INVITES_PER_RUN = 20;

type InUser = { name: string; email: string; department: string; adminOf: string[]; superAdmin: boolean; locations: string[] };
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
    if (!department && !adminOf.length && u?.superAdmin !== true) throw new UserError(`${email}: needs a department or an admin role.`);
    // Location (Team table, column D): cities, kept as written. Older scripts send none.
    const locations = Array.isArray(u?.locations)
      ? [...new Set((u.locations as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 60)).filter(Boolean))].slice(0, 20)
      : [];
    return { name, email, department, adminOf: [...new Set(adminOf)].sort(), superAdmin: u?.superAdmin === true, locations };
  });
  if (!users.some((u) => u.superAdmin && u.email === OWNER)) throw new UserError(`The snapshot has no Super Admin row for ${OWNER}.`);
  return { capturedAt: b.capturedAt, users };
}

/** Null when the request carries the sheet's secret; otherwise the refusal to send. */
export async function refuse(req: Request, env: Env): Promise<Response | null> {
  if (req.method !== "POST") return json({ ok: false, error: "Not found." }, 404);
  if (!env.DIRECTORY_SECRET || env.DIRECTORY_SECRET.length < 32) return json({ ok: false, error: "not_configured" }, 503);
  if (!(await sameSecret(req.headers.get("authorization") ?? "", `Bearer ${env.DIRECTORY_SECRET}`)))
    return json({ ok: false, error: "unauthorized" }, 401);
  return null;
}

export async function directorySync(req: Request, env: Env): Promise<Response> {
  const no = await refuse(req, env);
  if (no) return no;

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
      // People only in the Leadership table have no department: they are Leadership.
      const role = u.department || "leadership";
      stmts.push(
        env.DB.prepare(
          "INSERT INTO people (id, name, email, role, active, super_admin, created_at, admin_of, directory_synced_at, locations) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)",
        ).bind(crypto.randomUUID(), u.name, u.email, role, u.superAdmin ? 1 : 0, now, adminOf, now, JSON.stringify(u.locations)),
      );
    } else {
      updated++;
      // Someone who has joined may have changed their own name in the profile window: keep it.
      stmts.push(
        env.DB.prepare(
          `UPDATE people SET role = ?, admin_of = ?, active = 1, super_admin = ?, directory_synced_at = ?, locations = ?${p.joined_at ? "" : ", name = ?"} WHERE id = ?`,
        ).bind(...[u.department || p.role, adminOf, u.superAdmin || u.email === OWNER ? 1 : 0, now, JSON.stringify(u.locations), ...(p.joined_at ? [] : [u.name]), p.id]),
      );
    }
  }
  for (const p of existing.values()) {
    if (!inSheet.has(p.email) && p.active && p.email !== OWNER) {
      deactivated++;
      stmts.push(env.DB.prepare("UPDATE people SET active = 0, directory_synced_at = ? WHERE id = ?").bind(now, p.id));
    }
  }
  stmts.push(
    env.DB.prepare("INSERT INTO sync_state (key, value) VALUES ('directory', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(snap.capturedAt),
  );
  // Tickets raised before their raiser had a Location take it now (a DSA query already has the DSA's city).
  stmts.push(
    env.DB.prepare(
      `UPDATE tickets SET location = (SELECT group_concat(j.value, ', ') FROM people p, json_each(p.locations) j WHERE p.id = tickets.raised_by)
       WHERE location IS NULL AND from_team <> 'dsa'`,
    ),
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
        await audit(env, { actorLabel: "NB360 sheet sync (automatic)", action: "invite.send", target: p.email, note: "First invite, on joining the NB360 sheet" });
      } catch (e) {
        if (e instanceof UserError && e.message.includes("already has an account")) {
          await env.DB.prepare("UPDATE people SET invited_at = ? WHERE id = ?").bind(now, p.id).run();
        } else inviteNote.push(`${p.email}: ${(e as Error).message}`);
      }
    }
  } else inviteNote.push("CLERK_SECRET_KEY is not set, so no invites were sent.");

  return json({ ok: true, count: snap.users.length, added, updated, deactivated, invited, inviteNote });
}

/**
 * POST /directory/tickets — the sheet's Apps Script reads every ticket (same secret) and keeps one row per
 * ticket on the Internal Tickets tab, updated as tickets change. Times are ms since epoch; the script turns
 * them into dates. Each ticket carries `tab`: "internal" now; DSA and Branding tickets get their own later.
 */
export async function ticketsExport(req: Request, env: Env): Promise<Response> {
  const no = await refuse(req, env);
  if (no) return no;
  type R = {
    id: string; number: number; from_team: TicketTeam; to_team: TicketTeam; category: string; other_text: string | null;
    case_type: string | null; subject: string; description: string; details: string; deadline: number; status: string;
    waiting_on: string; parent_id: string | null; created_at: number; last_activity_at: number; closed_at: number | null;
    rating_tat: number | null; rating_quality: number | null; rating_comment: string | null; escalated_at: number | null;
    escalation_reason: string | null; raiser_name: string | null; raiser_email: string | null; assignee_name: string | null;
    parent_number: number | null; dsa_name: string | null; dsa_firm: string | null; dsa_mobile: string | null;
    dsa_email: string | null; dsa_code: string | null; dsa_city: string | null; vh_name: string | null;
    family: string | null; priority: string; esc_level: number; external_wait: string | null; ack_due: number | null;
    acknowledged_at: number | null; first_action_due: number | null; first_action_at: number | null; case_lan: string | null;
    case_bank: string | null; case_invoice_no: string | null; case_amount: number | null; case_date: string | null;
    duplicate_number: number | null; resolved_at: number | null; resolution: string | null; reopen_count: number;
    location: string | null; delete_reason: string | null; merged_number: number | null; incident_number: number | null;
  };
  const rows = (
    await env.DB.prepare(
      `SELECT t.*, r.name AS raiser_name, r.email AS raiser_email, a.name AS assignee_name, p.number AS parent_number, v.name AS vh_name, d.number AS duplicate_number, mg.number AS merged_number, inc.number AS incident_number
       FROM tickets t LEFT JOIN people r ON r.id = t.raised_by LEFT JOIN people a ON a.id = t.assignee_id
       LEFT JOIN tickets p ON p.id = t.parent_id LEFT JOIN tickets d ON d.id = t.duplicate_of LEFT JOIN tickets mg ON mg.id = t.merged_into LEFT JOIN incidents inc ON inc.id = t.incident_id LEFT JOIN vhs v ON v.dsa_code = t.vh_code ORDER BY t.created_at LIMIT 10000`,
    ).all<R>()
  ).results;
  const base = env.APP_URL ?? new URL(req.url).origin;
  const tickets = rows.map((t) => {
    let details: { label: string; value: string }[] = [];
    try {
      details = JSON.parse(t.details);
    } catch {}
    const open = t.status === "open";
    let evidence = "";
    try {
      const r = t.resolution ? (JSON.parse(t.resolution) as { evidence: { label: string; value: string }[]; note: string }) : null;
      evidence = r ? [...r.evidence.map((e) => `${e.label}: ${e.value}`), r.note].filter(Boolean).join("\n") : "";
    } catch {}
    return {
      tab: t.number < 0 ? "dsa" : "internal",
      ticketId: ticketName(t),
      raisedAt: t.created_at,
      // DSA tickets: the DSA (with their city and VH) raised it, or CRM asked the DSA.
      raisedBy:
        t.from_team === "dsa"
          ? [t.dsa_name, t.dsa_firm, t.dsa_code ? `DSA code ${t.dsa_code}` : "", t.dsa_city, t.vh_name ? `VH ${t.vh_name}` : ""].filter(Boolean).join(", ")
          : (t.raiser_name ?? "") + (t.to_team === "dsa" ? ` (to ${t.dsa_name ?? "DSA"}, DSA code ${t.dsa_code ?? "?"}${t.vh_name ? `, VH ${t.vh_name}` : ""})` : ""),
      raiserEmail: t.from_team === "dsa" ? [t.dsa_mobile, t.dsa_email].filter(Boolean).join(" · ") : (t.raiser_email ?? ""),
      fromTeam: TEAM_LABEL[t.from_team] ?? t.from_team,
      toTeam: TEAM_LABEL[t.to_team] ?? t.to_team,
      queryType: categoryLabel(t.from_team, t.to_team, t.category) + (t.other_text ? `: ${t.other_text}` : ""),
      caseType: t.case_type ? t.case_type.toUpperCase() : "",
      subject: t.subject,
      description: t.description,
      partnerCrmId: details.find((d) => d.label === PARTNER_CRM_LABEL)?.value ?? "",
      details: details.filter((d) => d.label !== PARTNER_CRM_LABEL).map((d) => `${d.label}: ${d.value}`).join("\n"),
      linkedTo: t.parent_number !== null ? ticketName({ number: t.parent_number }) : "",
      deadline: t.deadline,
      status: open
        ? "Open"
        : t.status === "resolved"
          ? "Resolved (to confirm)"
          : t.status === "deleted"
            ? `Deleted: ${t.delete_reason ?? ""}`
            : t.merged_number !== null
              ? `Closed (merged into ${ticketName({ number: t.merged_number })})`
              : "Closed",
      waitingOn: open ? (t.waiting_on === "handler" ? (t.to_team === "dsa" ? "DSA / VH" : TEAM_LABEL[t.to_team]) : t.from_team === "dsa" ? "DSA / VH" : "Raiser") : "",
      assignee: t.assignee_name ?? "",
      overdue: open && t.deadline < Date.now() ? "Yes" : "",
      escalatedAt: t.escalated_at,
      escalationReason: t.escalation_reason ?? "",
      closedAt: t.closed_at,
      tatRating: t.rating_tat,
      qualityRating: t.rating_quality,
      feedback: t.rating_comment ?? "",
      lastActivityAt: t.last_activity_at,
      link: `${base}/#tickets:${t.id}`,
      family: t.family ?? categoryOf(t.from_team, t.to_team, t.category)?.family ?? "",
      priority: t.priority,
      escalationLevel: t.esc_level,
      externalWait: t.external_wait ?? "",
      ackDue: t.ack_due,
      acknowledgedAt: t.acknowledged_at,
      firstActionDue: t.first_action_due,
      firstActionAt: t.first_action_at,
      lan: t.case_lan ?? "",
      bank: t.case_bank ?? "",
      dsaCode: t.dsa_code ?? "",
      invoiceNo: t.case_invoice_no ?? "",
      amount: t.case_amount,
      caseDate: t.case_date ?? "",
      duplicateOf: t.duplicate_number !== null ? ticketName({ number: t.duplicate_number }) : "",
      location: t.location ?? "",
      resolvedAt: t.resolved_at,
      resolution: evidence,
      reopenCount: t.reopen_count,
      incident: t.incident_number !== null ? incidentNo(t.incident_number) : "",
    };
  });
  return json({ ok: true, count: tickets.length, tickets });
}

/**
 * POST /directory/registers — the sheet's Apps Script reads the Hold register and the Missing-MIS register (same
 * secret) and keeps one row per entry on the "Hold Register" and "Missing MIS" tabs.
 */
export async function registersExport(req: Request, env: Env): Promise<Response> {
  const no = await refuse(req, env);
  if (no) return no;
  const { holds, mis } = await registersForSheet(env);
  const tracker = await trackerForSheet(env);
  const branding = await brandingForSheet(env);
  return json({ ok: true, holdCount: holds.length, misCount: mis.length, trackerCount: tracker.length, brandingCount: branding.length, holds, mis, tracker, branding });
}
