/**
 * Branding requests. People ask Branding for a creative here; CreateVE is where Branding does the work.
 *
 * - Staff raise in NB 360 as themselves. VHs (in VH360) and DSAs (through their VH's help link) don't have
 *   nobroker.in addresses, so their requests go to CreateVE under the Branding account (BRANDING_REQUESTER_EMAIL),
 *   with who asked written at the top of the brief. The VH can follow their DSAs' requests.
 * - The form is CreateVE's own, without the deadline: the Branding admin sets that in CreateVE.
 * - CreateVE tells NB 360 of every stage change (a signed webhook); NB 360 also checks open requests every hour, so a
 *   missed webhook only delays an update.
 * - On delivery the requester accepts (closing it with a 0–5 rating for speed and quality) or asks for changes. After
 *   two rounds of changes, the Brand lead decides whether a third goes ahead.
 * - Every call to CreateVE goes through an outbox: tried at once, then every hour until it goes through.
 */
import { type Ctx, type Env, type Person, UserError, all, isAdminOf, newId, notify, one, requireTicketUser, run, str } from "./api";
import { TEAM_LABEL, type TicketTeam } from "../src/nb360/ticketRules";
import { audit } from "./settings";
import type { Vh } from "./vhAuth";
import { type DsaDetails, dsaDetails, normRef, refSuffix, vhBySlug } from "./dsa";

// ---------- CreateVE's form (minus the deadline) ----------

export const TYPES = { poster: "Poster", infographic: "Infographic", deck_pdf: "Deck (PDF)", deck_ppt: "Deck (PPT)", video: "Video", event: "Event", other: "Other" } as const;
export const STYLES = { minimalistic: "Minimalistic", infographic: "Infographic", info_heavy: "Information-heavy" } as const;
export const AUDIENCES = { one_vh: "One VH and their DSAs", all_vhs: "All VHs", internal: "Internal teams" } as const;
type Type = keyof typeof TYPES;
const TAKES_STYLE = new Set<Type>(["poster", "infographic", "deck_pdf", "deck_ppt"]);
const LIMITS = { title: 120, brief: 4000, purpose: 1000, files: 10 };
export const MAX_FREE_ROUNDS = 2;

const STAGE_LABEL: Record<string, string> = {
  sending: "Sending to Branding",
  raised: "Request received",
  in_review: "Under review",
  accepted: "Accepted",
  todo: "To do",
  in_progress: "Work in progress",
  done: "Done",
  shared: "Delivered",
  delivered: "Delivered",
  declined: "Declined",
};
const isDelivered = (stage: string) => stage === "shared" || stage === "delivered";

const text = (v: unknown, max: number) => str(v).trim().replace(/\r\n/g, "\n").slice(0, max);
const no = (n: number) => `NBBR${String(n).padStart(6, "0")}`;

/** A Google Drive or Docs link to a file, as CreateVE takes them (folders aren't). */
function driveLink(link: string) {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || !["drive.google.com", "docs.google.com"].includes(u.hostname.toLowerCase())) return false;
  return /\/d\/[A-Za-z0-9_-]{10,}/.test(u.pathname) || /^[A-Za-z0-9_-]{10,}$/.test(u.searchParams.get("id") ?? "");
}

function cleanFiles(v: unknown): string[] {
  const list = (Array.isArray(v) ? v : typeof v === "string" ? v.split(/\s+/) : []).map((f) => str(f).trim()).filter(Boolean);
  const unique = [...new Set(list)];
  if (unique.length > LIMITS.files) throw new UserError(`Add at most ${LIMITS.files} Drive links.`);
  for (const f of unique) {
    if (!driveLink(f)) throw new UserError(`"${f.slice(0, 80)}" isn't a Google Drive link. Upload the file to Drive, share it with nobroker.in, and paste its link.`);
  }
  return unique;
}

type Form = { title: string; type: Type; style: keyof typeof STYLES | null; brief: string; purpose: string; audience: keyof typeof AUDIENCES; files: string[] };

function readForm(a: Record<string, unknown>, audiences: (keyof typeof AUDIENCES)[]): Form {
  const title = text(a.title, LIMITS.title);
  if (!title) throw new UserError("Add a title.");
  const type = str(a.type) as Type;
  if (!Object.hasOwn(TYPES, type)) throw new UserError("Choose what you need.");
  let style = str(a.style) as keyof typeof STYLES;
  if (!TAKES_STYLE.has(type)) style = "" as never;
  else if (!Object.hasOwn(STYLES, style)) throw new UserError("Choose a style for posters, infographics and decks.");
  const brief = text(a.brief, LIMITS.brief);
  if (!brief) throw new UserError("Describe what you need in the brief.");
  const purpose = text(a.purpose, LIMITS.purpose);
  if (!purpose) throw new UserError("Say what it's for.");
  const audience = (audiences.length === 1 ? audiences[0] : str(a.audience)) as keyof typeof AUDIENCES;
  if (!audiences.includes(audience)) throw new UserError("Choose who will see it.");
  return { title, type, style: style || null, brief, purpose, audience, files: cleanFiles(a.files) };
}

// ---------- Rows ----------

export type BrandingRow = {
  id: string; number: number; ref: string | null; raised_kind: "staff" | "vh" | "dsa"; raised_by: string | null; raiser_name: string; raiser_email: string | null;
  raiser_team: string | null; vh_code: string | null; dsa_name: string | null; dsa_code: string | null; dsa_mobile: string | null; dsa_email: string | null;
  dsa_city: string | null; title: string; type: Type; style: string | null; brief: string; purpose: string; audience: keyof typeof AUDIENCES; files: string;
  createve_as: string | null; createve_code: string | null; stage: string; stage_label: string; deadline: number | null; delivered: string;
  delivered_at: number | null; decline_reason: string | null; changes_asked: string | null; rounds: number; extra_round: string | null;
  extra_brief: string | null; extra_files: string | null; status: "open" | "accepted" | "closed" | "declined"; rating_speed: number | null;
  rating_quality: number | null; rating_comment: string | null; closed_at: number | null; closed_by: string | null; close_note: string | null;
  synced_at: number | null; created_at: number; updated_at: number;
};
type Event = { at: number; label: string; note: string | null; by_label: string | null };

const getRow = (env: Env, id: unknown) => one<BrandingRow>(env, "SELECT * FROM branding_requests WHERE id = ?", str(id));

async function event(env: Env, id: string, label: string, note: string | null = null, by: string | null = null) {
  await run(env, "INSERT INTO branding_events (id, request_id, at, label, note, by_label) VALUES (?, ?, ?, ?, ?, ?)", newId(), id, Date.now(), label, note, by);
}

const STATUS_LABEL = { open: "Open", accepted: "Accepted", closed: "Closed", declined: "Declined by Branding" } as const;

/** What the requester's side does next. */
function nextStep(r: BrandingRow) {
  if (r.status !== "open") return null;
  if (r.extra_round === "asked") return "waiting_brand_lead";
  if (r.changes_asked && r.stage === "in_review") return "revise";
  if (isDelivered(r.stage)) return "review";
  return null;
}

/** One request as people in NB 360 and VH360 see it. `full` adds the DSA's contact details (staff only). */
async function view(env: Env, r: BrandingRow, full: boolean) {
  const events = await all<Event>(env, "SELECT at, label, note, by_label FROM branding_events WHERE request_id = ? ORDER BY at", r.id);
  const pending = await one<{ error: string | null; attempts: number; op: string }>(env, "SELECT error, attempts, op FROM branding_outbox WHERE request_id = ? ORDER BY created_at LIMIT 1", r.id);
  const vh = r.vh_code ? await one<{ name: string }>(env, "SELECT name FROM vhs WHERE dsa_code = ?", r.vh_code) : null;
  return {
    id: r.id,
    no: no(r.number),
    ref: r.ref,
    title: r.title,
    type: r.type,
    typeLabel: TYPES[r.type] ?? r.type,
    style: r.style,
    styleLabel: r.style ? (STYLES[r.style as keyof typeof STYLES] ?? r.style) : null,
    brief: r.brief,
    purpose: r.purpose,
    audience: r.audience,
    audienceLabel: AUDIENCES[r.audience] ?? r.audience,
    files: JSON.parse(r.files) as string[],
    raisedKind: r.raised_kind,
    raiser: r.raiser_name,
    raiserTeam: r.raiser_team ? (TEAM_LABEL[r.raiser_team as TicketTeam] ?? r.raiser_team) : null,
    vh: vh?.name ?? null,
    dsa: r.dsa_name ? { name: r.dsa_name, code: r.dsa_code, city: r.dsa_city, ...(full ? { mobile: r.dsa_mobile, email: r.dsa_email } : {}) } : null,
    createveCode: full ? r.createve_code : null,
    stage: r.stage,
    stageLabel: r.status === "open" ? r.stage_label : STATUS_LABEL[r.status],
    deadline: r.deadline,
    delivered: JSON.parse(r.delivered) as { version: number; driveLink: string }[],
    deliveredAt: r.delivered_at,
    declineReason: r.decline_reason,
    changesAsked: r.changes_asked,
    rounds: r.rounds,
    freeRoundsLeft: Math.max(0, MAX_FREE_ROUNDS - r.rounds),
    extraRound: r.extra_round,
    extraBrief: r.extra_round === "asked" ? r.extra_brief : null,
    status: r.status,
    next: nextStep(r),
    rating: r.rating_speed != null ? { speed: r.rating_speed, quality: r.rating_quality, comment: r.rating_comment } : null,
    closedAt: r.closed_at,
    closeNote: r.close_note,
    sending: pending ? { op: pending.op, error: pending.error, attempts: pending.attempts } : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    events: events.map((e) => ({ at: e.at, label: e.label, note: e.note, by: e.by_label })),
  };
}

const summary = (r: BrandingRow) => ({
  id: r.id,
  no: no(r.number),
  ref: r.ref,
  title: r.title,
  typeLabel: TYPES[r.type] ?? r.type,
  raiser: r.raiser_name,
  raisedKind: r.raised_kind,
  dsa: r.dsa_name,
  stageLabel: r.status === "open" ? r.stage_label : STATUS_LABEL[r.status],
  status: r.status,
  next: nextStep(r),
  deadline: r.deadline,
  rounds: r.rounds,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ---------- CreateVE ----------

class CreateVeError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const createveReady = (env: Env) => !!(env.CREATEVE_API_URL && env.CREATEVE_API_KEY && env.CREATEVE_API_KEY.length >= 24);

async function createve(env: Env, method: "GET" | "POST", path: string, body?: unknown) {
  if (!createveReady(env)) throw new CreateVeError(0, "The link to CreateVE isn't set up yet.");
  let res: Response;
  try {
    res = await fetch(`${env.CREATEVE_API_URL!.replace(/\/+$/, "")}${path}`, {
      method,
      headers: { authorization: `Bearer ${env.CREATEVE_API_KEY}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new CreateVeError(0, `CreateVE didn't answer (${(e as Error).message}).`);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string } & Record<string, unknown>;
  if (!res.ok) throw new CreateVeError(res.status, data.error ?? `CreateVE answered ${res.status}.`);
  return data;
}

/** The email CreateVE knows this requester by: the staff member's own, or the Branding account for VHs and DSAs. */
function createveAs(env: Env, r: { raised_kind: string; raiser_email: string | null }) {
  if (r.raised_kind === "staff") return r.raiser_email;
  const email = (env.BRANDING_REQUESTER_EMAIL ?? "").trim().toLowerCase();
  return /^[^\s@]+@nobroker\.in$/.test(email) ? email : null;
}

/** For VH and DSA requests: who asked, at the top of the brief, since CreateVE sees them as the Branding account. */
async function briefFor(env: Env, r: BrandingRow, brief: string) {
  if (r.raised_kind === "staff") return brief;
  const vh = r.vh_code ? await one<{ name: string; email: string }>(env, "SELECT name, email FROM vhs WHERE dsa_code = ?", r.vh_code) : null;
  const who =
    r.raised_kind === "vh"
      ? `Raised in VH360 by ${r.raiser_name} (VH${vh?.email ? `, ${vh.email}` : ""}).`
      : `Raised by ${r.dsa_name} (DSA ${r.dsa_code}, ${r.dsa_city}) through ${vh?.name ?? "their VH"}'s help link. Contact them through their VH${vh?.email ? ` (${vh.email})` : ""}.`;
  return `${who} NB 360 ${no(r.number)}.\n\n${brief}`.slice(0, LIMITS.brief);
}

/** The request as CreateVE shows its requester (GET /api/v1/requests/{code}), applied here. */
type CreateVeView = {
  trackingCode: string; stage: string; stageLabel?: string; deadline?: number | null; declineReason?: string | null; changesAsked?: string | null;
  deliveredLinks?: { version: number; driveLink: string }[];
};

async function applyView(env: Env, r: BrandingRow, v: CreateVeView, note: string | null = null) {
  if (v.trackingCode !== r.createve_code) return false; // an older round: what counts is the current one
  const stage = STAGE_LABEL[v.stage] ? v.stage : r.stage;
  const label = STAGE_LABEL[stage];
  const delivered = isDelivered(stage) ? (v.deliveredLinks ?? []).filter((d) => typeof d?.driveLink === "string").slice(0, 20) : [];
  const deadline = typeof v.deadline === "number" ? v.deadline : null;
  const changesAsked = stage === "in_review" && typeof v.changesAsked === "string" ? v.changesAsked.slice(0, 1000) || "Branding asked for a clearer brief." : null;
  const declined = stage === "declined";
  const now = Date.now();
  const changed = stage !== r.stage || deadline !== r.deadline || changesAsked !== r.changes_asked || JSON.stringify(delivered) !== r.delivered;
  await run(
    env,
    `UPDATE branding_requests SET stage = ?, stage_label = ?, deadline = ?, delivered = ?, delivered_at = CASE WHEN ? AND delivered_at IS NULL THEN ? ELSE delivered_at END,
       decline_reason = ?, changes_asked = ?, status = CASE WHEN ? AND status = 'open' THEN 'declined' ELSE status END,
       closed_at = CASE WHEN ? AND closed_at IS NULL THEN ? ELSE closed_at END, synced_at = ?, updated_at = CASE WHEN ? THEN ? ELSE updated_at END WHERE id = ?`,
    stage, label, deadline, JSON.stringify(delivered), isDelivered(stage) ? 1 : 0, now,
    declined ? str(v.declineReason).slice(0, 1000) || null : null, changesAsked, declined ? 1 : 0,
    declined ? 1 : 0, now, now, changed ? 1 : 0, now, r.id,
  );
  if (!changed) return false;
  if (stage !== r.stage) {
    const extra = declined ? str(v.declineReason) || null : changesAsked ?? note;
    await event(env, r.id, isDelivered(stage) ? "Delivered" : label, extra, "Branding");
    const title = isDelivered(stage)
      ? `${no(r.number)} delivered: check it and accept, or ask for changes`
      : declined
        ? `${no(r.number)} was declined by Branding`
        : changesAsked
          ? `${no(r.number)}: Branding asked you to change the brief`
          : `${no(r.number)} is now: ${label}`;
    if (r.raised_by) await notify(env, [r.raised_by], { kind: "branding", title, link: `#branding:${r.id}` });
  } else if (deadline !== r.deadline && deadline) {
    await event(env, r.id, "Deadline set", null, "Branding");
  }
  return true;
}

/** Sends this request's waiting calls to CreateVE, in order. Stops at the first that fails; it's tried again later. */
async function flush(env: Env, requestId: string) {
  const ops = await all<{ id: string; op: string; body: string; attempts: number }>(env, "SELECT id, op, body, attempts FROM branding_outbox WHERE request_id = ? ORDER BY created_at", requestId);
  for (const o of ops) {
    const r = await getRow(env, requestId);
    if (!r) return;
    const as = r.createve_as ?? createveAs(env, r);
    try {
      if (!as) throw new CreateVeError(0, "The Branding account for VH and DSA requests isn't set up yet (BRANDING_REQUESTER_EMAIL).");
      const body = JSON.parse(o.body) as { brief: string; files: string[] };
      if (o.op === "submit") {
        const res = (await createve(env, "POST", "/api/v1/requests", {
          requester: { email: as, name: r.raised_kind === "staff" ? r.raiser_name : `${r.raiser_name} (${r.raised_kind === "vh" ? "VH" : "DSA"}, via NB 360)`, vertical: r.raised_kind === "staff" ? (TEAM_LABEL[r.raiser_team as TicketTeam] ?? r.raiser_team ?? undefined) : "VH360" },
          title: r.title,
          type: r.type,
          style: r.style ?? undefined,
          brief: await briefFor(env, r, r.brief),
          purpose: r.purpose,
          files: JSON.parse(r.files),
          audience: r.audience,
        })) as { trackingCode: string };
        await run(env, "INSERT OR IGNORE INTO branding_codes (code, request_id, round) VALUES (?, ?, 0)", res.trackingCode, r.id);
        await run(env, "UPDATE branding_requests SET createve_as = ?, createve_code = ?, stage = 'raised', stage_label = ?, synced_at = ?, updated_at = ? WHERE id = ?", as, res.trackingCode, STAGE_LABEL.raised, Date.now(), Date.now(), r.id);
        await event(env, r.id, "Sent to Branding", null, "NB 360");
      } else if (o.op === "changes") {
        if (!r.createve_code) throw new CreateVeError(0, "Not sent to CreateVE yet.");
        const res = (await createve(env, "POST", `/api/v1/requests/${encodeURIComponent(r.createve_code)}/changes`, { requesterEmail: as, brief: await briefFor(env, r, body.brief), files: body.files })) as { trackingCode: string };
        await run(env, "INSERT OR IGNORE INTO branding_codes (code, request_id, round) VALUES (?, ?, ?)", res.trackingCode, r.id, r.rounds);
        await run(
          env,
          "UPDATE branding_requests SET createve_code = ?, stage = 'raised', stage_label = ?, delivered = '[]', delivered_at = NULL, deadline = NULL, changes_asked = NULL, synced_at = ?, updated_at = ? WHERE id = ?",
          res.trackingCode, STAGE_LABEL.raised, Date.now(), Date.now(), r.id,
        );
        await event(env, r.id, `Changes sent to Branding (round ${r.rounds})`, null, "NB 360");
      } else if (o.op === "revise") {
        if (!r.createve_code) throw new CreateVeError(0, "Not sent to CreateVE yet.");
        await createve(env, "POST", `/api/v1/requests/${encodeURIComponent(r.createve_code)}/revise`, { requesterEmail: as, brief: await briefFor(env, r, body.brief), files: body.files });
        await run(env, "UPDATE branding_requests SET changes_asked = NULL, updated_at = ? WHERE id = ?", Date.now(), r.id);
        await event(env, r.id, "Revised brief sent to Branding", null, "NB 360");
      }
      await run(env, "DELETE FROM branding_outbox WHERE id = ?", o.id);
    } catch (e) {
      const msg = e instanceof CreateVeError ? e.message : `Something went wrong (${(e as Error).message}).`;
      await run(env, "UPDATE branding_outbox SET attempts = attempts + 1, error = ? WHERE id = ?", msg.slice(0, 500), o.id);
      if (!(e instanceof CreateVeError)) console.error("branding flush", e);
      return;
    }
  }
}

async function queue(env: Env, requestId: string, op: "submit" | "changes" | "revise", body: { brief: string; files: string[] }) {
  await run(env, "INSERT INTO branding_outbox (id, request_id, op, body, created_at) VALUES (?, ?, ?, ?, ?)", newId(), requestId, op, JSON.stringify(body), Date.now());
  await flush(env, requestId);
}

/** Reads one request's state from CreateVE and applies it. */
async function refresh(env: Env, r: BrandingRow) {
  if (!r.createve_code || !r.createve_as || r.status !== "open") return false;
  const res = (await createve(env, "GET", `/api/v1/requests/${encodeURIComponent(r.createve_code)}?requesterEmail=${encodeURIComponent(r.createve_as)}`)) as { request: CreateVeView };
  return applyView(env, r, res.request);
}

/** Hourly: retries waiting calls, then checks open requests not heard of for an hour. */
export async function brandingHourly(env: Env) {
  if (!createveReady(env)) return { sent: 0, checked: 0 };
  const waiting = await all<{ request_id: string }>(env, "SELECT DISTINCT request_id FROM branding_outbox WHERE attempts < 48 LIMIT 30");
  for (const w of waiting) await flush(env, w.request_id);
  const stale = await all<BrandingRow>(
    env,
    "SELECT * FROM branding_requests WHERE status = 'open' AND createve_code IS NOT NULL AND (synced_at IS NULL OR synced_at < ?) ORDER BY synced_at LIMIT 40",
    Date.now() - 3_600_000,
  );
  let checked = 0;
  for (const r of stale) {
    try {
      await refresh(env, r);
      checked++;
    } catch (e) {
      console.warn("branding refresh", no(r.number), (e as Error).message);
    }
  }
  return { sent: waiting.length, checked };
}

// ---------- CreateVE's webhook ----------

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function signatureOk(secret: string, ts: string | null, sig: string | null, body: string) {
  const t = Number(ts);
  if (!sig || !Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = enc.encode(`sha256=${hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${body}`)))}`);
  const got = enc.encode(sig);
  return want.byteLength === got.byteLength && crypto.subtle.timingSafeEqual(want, got);
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** POST /createve/webhook: CreateVE's signed stage update. Answers 200 for any request it doesn't know, so CreateVE stops retrying. */
export async function createveWebhook(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") return reply({ error: "Not found." }, 404);
  if (!env.CREATEVE_WEBHOOK_SECRET || env.CREATEVE_WEBHOOK_SECRET.length < 24) return reply({ error: "not_configured" }, 503);
  const body = await req.text();
  if (body.length > 100_000) return reply({ error: "too_large" }, 413);
  if (!(await signatureOk(env.CREATEVE_WEBHOOK_SECRET, req.headers.get("x-createve-timestamp"), req.headers.get("x-createve-signature"), body))) {
    return reply({ error: "bad_signature" }, 401);
  }
  let payload: { event?: string; note?: string | null; request?: CreateVeView };
  try {
    payload = JSON.parse(body);
  } catch {
    return reply({ error: "bad_json" }, 400);
  }
  const code = str(payload.request?.trackingCode);
  const owner = code ? await one<{ request_id: string }>(env, "SELECT request_id FROM branding_codes WHERE code = ?", code) : null;
  const r = owner ? await getRow(env, owner.request_id) : null;
  if (!r || r.status !== "open") return reply({ ok: true, applied: false });
  const applied = await applyView(env, r, payload.request!, typeof payload.note === "string" ? payload.note.slice(0, 500) : null);
  return reply({ ok: true, applied });
}

// ---------- What requesters do ----------

type Actor = { label: string; personId: string | null };

async function insertRequest(
  env: Env,
  f: Form,
  who: { kind: "staff" | "vh" | "dsa"; personId?: string; name: string; email?: string | null; team?: string | null; vhCode?: string | null; dsa?: DsaDetails },
) {
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newId();
    const n = (await one<{ n: number }>(env, "SELECT COALESCE(MAX(number), 0) + 1 AS n FROM branding_requests"))!.n;
    const ref = who.kind === "dsa" ? `DSAC${String(n).padStart(6, "0")}-${refSuffix()}` : null;
    try {
      await run(
        env,
        `INSERT INTO branding_requests (id, number, ref, raised_kind, raised_by, raiser_name, raiser_email, raiser_team, vh_code, dsa_name, dsa_code, dsa_mobile, dsa_email, dsa_city,
           title, type, style, brief, purpose, audience, files, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, n, ref, who.kind, who.personId ?? null, who.name, who.email ?? null, who.team ?? null, who.vhCode ?? null,
        who.dsa?.name ?? null, who.dsa?.code ?? null, who.dsa?.mobile ?? null, who.dsa?.email ?? null, who.dsa?.city ?? null,
        f.title, f.type, f.style, f.brief, f.purpose, f.audience, JSON.stringify(f.files), now, now,
      );
    } catch (e) {
      if (String(e).includes("UNIQUE")) continue;
      throw e;
    }
    await event(env, id, "Raised", null, who.kind === "staff" ? who.name : `${who.name} (${who.kind === "vh" ? "VH" : "DSA"})`);
    await queue(env, id, "submit", { brief: f.brief, files: f.files });
    return (await getRow(env, id))!;
  }
  throw new UserError("Couldn't save the request. Try again.");
}

function ratingOf(v: unknown, what: string) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 5) throw new UserError(`Rate ${what} from 0 to 5.`);
  return n;
}

async function accept(env: Env, r: BrandingRow, a: { speed: unknown; quality: unknown; comment?: unknown }, by: Actor) {
  if (r.status !== "open") throw new UserError("This request is already closed.");
  if (!isDelivered(r.stage)) throw new UserError("You can accept it once Branding has delivered it.");
  const speed = ratingOf(a.speed, "the speed");
  const quality = ratingOf(a.quality, "the quality");
  const comment = text(a.comment, 1000) || null;
  await run(
    env,
    "UPDATE branding_requests SET status = 'accepted', rating_speed = ?, rating_quality = ?, rating_comment = ?, closed_at = ?, closed_by = ?, extra_round = NULL, updated_at = ? WHERE id = ? AND status = 'open'",
    speed, quality, comment, Date.now(), by.label, Date.now(), r.id,
  );
  await event(env, r.id, `Accepted: speed ${speed}/5, quality ${quality}/5`, comment, by.label);
}

async function brandLeads(env: Env) {
  const supers = await all<{ id: string }>(env, "SELECT id FROM people WHERE active = 1 AND super_admin = 1");
  const admins = await all<{ id: string; admin_of: string }>(env, "SELECT id, admin_of FROM people WHERE active = 1 AND admin_of LIKE '%branding%'");
  return [...new Set([...supers.map((p) => p.id), ...admins.filter((p) => (JSON.parse(p.admin_of || "[]") as string[]).includes("branding")).map((p) => p.id)])];
}

async function askChanges(env: Env, r: BrandingRow, a: { brief: unknown; files?: unknown }, by: Actor) {
  if (r.status !== "open") throw new UserError("This request is closed. Raise a new one.");
  if (!isDelivered(r.stage)) throw new UserError("You can ask for changes once Branding has delivered it.");
  if (r.extra_round === "asked") throw new UserError("The Brand lead is deciding on your last changes.");
  const brief = text(a.brief, LIMITS.brief);
  if (!brief) throw new UserError("Describe the changes you need.");
  const files = cleanFiles(a.files);
  if (r.rounds >= MAX_FREE_ROUNDS) {
    await run(env, "UPDATE branding_requests SET extra_round = 'asked', extra_brief = ?, extra_files = ?, updated_at = ? WHERE id = ?", brief, JSON.stringify(files), Date.now(), r.id);
    await event(env, r.id, `Asked for a round ${r.rounds + 1} of changes: waiting for the Brand lead`, brief, by.label);
    await notify(env, await brandLeads(env), { kind: "branding", title: `${no(r.number)}: decide on a round ${r.rounds + 1} of changes (${r.title})`, link: `#branding:${r.id}` });
    return;
  }
  await run(env, "UPDATE branding_requests SET rounds = rounds + 1, updated_at = ? WHERE id = ?", Date.now(), r.id);
  await event(env, r.id, `Asked for changes (round ${r.rounds + 1} of ${MAX_FREE_ROUNDS})`, brief, by.label);
  await queue(env, r.id, "changes", { brief, files });
}

async function revise(env: Env, r: BrandingRow, a: { brief: unknown; files?: unknown }, by: Actor) {
  if (r.status !== "open" || !r.changes_asked) throw new UserError("Branding hasn't asked for a new brief.");
  const brief = text(a.brief, LIMITS.brief);
  if (!brief) throw new UserError("Write the new brief.");
  const files = cleanFiles(a.files);
  await run(env, "UPDATE branding_requests SET brief = ?, files = ?, updated_at = ? WHERE id = ?", brief, JSON.stringify([...new Set([...JSON.parse(r.files), ...files])].slice(0, LIMITS.files)), Date.now(), r.id);
  await event(env, r.id, "Brief changed", null, by.label);
  await queue(env, r.id, "revise", { brief, files });
}

// ---------- Who sees what (staff) ----------

/** The Brand lead: super admins and Branding's admins. They decide on third rounds and see every request. */
export const isBrandLead = (p: Person) => !!p.super_admin || isAdminOf(p, "branding" as TicketTeam);
const seesAllBranding = (p: Person) => isBrandLead(p) || p.role === "branding";
const staffSees = (p: Person, r: BrandingRow) => seesAllBranding(p) || r.raised_by === p.id;

async function staffRow(ctx: Ctx, id: unknown) {
  const { me } = await requireTicketUser(ctx);
  const r = await getRow(ctx.env, id);
  if (!r || !staffSees(me, r)) throw new UserError("That request isn't one you can see.");
  return { me, r };
}
const staffActs = (me: Person, r: BrandingRow) => {
  if (r.raised_by !== me.id) throw new UserError("Only the person who raised it can do this.");
};

const options = (env: Env, audiences: (keyof typeof AUDIENCES)[]) => ({
  types: Object.entries(TYPES).map(([code, label]) => ({ code, label, takesStyle: TAKES_STYLE.has(code as Type) })),
  styles: Object.entries(STYLES).map(([code, label]) => ({ code, label })),
  audiences: audiences.map((code) => ({ code, label: AUDIENCES[code] })),
  limits: LIMITS,
  maxFreeRounds: MAX_FREE_ROUNDS,
  connected: createveReady(env),
});

export const brandingHandlers = {
  "branding.options": async (ctx: Ctx, _a: Record<string, never>) => {
    const { me } = await requireTicketUser(ctx);
    return { ...options(ctx.env, ["internal", "one_vh", "all_vhs"]), seesAll: seesAllBranding(me), brandLead: isBrandLead(me) };
  },

  "branding.list": async (ctx: Ctx, a: { view?: "mine" | "open" | "review" | "closed" | "all"; search?: string; source?: "staff" | "vh" | "dsa" | "" }) => {
    const { me } = await requireTicketUser(ctx);
    const all_ = seesAllBranding(me);
    const v = a?.view ?? (all_ ? "open" : "mine");
    const where: string[] = [];
    const binds: unknown[] = [];
    if (!all_ || v === "mine") {
      where.push("raised_by = ?");
      binds.push(me.id);
    }
    if (v === "open") where.push("status = 'open'");
    if (v === "review") where.push("status = 'open' AND (extra_round = 'asked' OR stage IN ('shared', 'delivered'))");
    if (v === "closed") where.push("status <> 'open'");
    if (all_ && a?.source && ["staff", "vh", "dsa"].includes(a.source)) {
      where.push("raised_kind = ?");
      binds.push(a.source);
    }
    const q = text(a?.search, 60);
    if (q) {
      const n = /^(?:NBBR)?0*(\d+)$/i.exec(q);
      where.push("(title LIKE ? OR raiser_name LIKE ? OR COALESCE(dsa_name, '') LIKE ? OR number = ?)");
      binds.push(`%${q}%`, `%${q}%`, `%${q}%`, n ? Number(n[1]) : -1);
    }
    const rows = await all<BrandingRow>(ctx.env, `SELECT * FROM branding_requests ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC LIMIT 200`, ...binds);
    // The separate Branding track in reports: counts and ratings over everything this person can see.
    const scope = all_ ? "" : "WHERE raised_by = ?";
    const stats = await one<{ open: number; review: number; brandLead: number; accepted: number; declined: number; speed: number | null; quality: number | null }>(
      ctx.env,
      `SELECT SUM(status = 'open') AS open, SUM(status = 'open' AND stage IN ('shared', 'delivered') AND extra_round IS NULL) AS review,
              SUM(status = 'open' AND extra_round = 'asked') AS brandLead, SUM(status = 'accepted') AS accepted, SUM(status = 'declined') AS declined,
              AVG(rating_speed) AS speed, AVG(rating_quality) AS quality FROM branding_requests ${scope}`,
      ...(all_ ? [] : [me.id]),
    );
    return { rows: rows.map(summary), seesAll: all_, view: v, stats: stats! };
  },

  "branding.get": async (ctx: Ctx, a: { id: string }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    return { request: await view(ctx.env, r, seesAllBranding(me)), mine: r.raised_by === me.id, brandLead: isBrandLead(me), seesAll: seesAllBranding(me) };
  },

  "branding.create": async (ctx: Ctx, a: Record<string, unknown>) => {
    const { me } = await requireTicketUser(ctx);
    const f = readForm(a, ["internal", "one_vh", "all_vhs"]);
    const r = await insertRequest(ctx.env, f, { kind: "staff", personId: me.id, name: me.name, email: me.email, team: me.role });
    return { id: r.id, no: no(r.number) };
  },

  "branding.accept": async (ctx: Ctx, a: { id: string; speed: number; quality: number; comment?: string }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    staffActs(me, r);
    await accept(ctx.env, r, a, { label: me.name, personId: me.id });
    return true;
  },

  "branding.changes": async (ctx: Ctx, a: { id: string; brief: string; files?: string[] }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    staffActs(me, r);
    await askChanges(ctx.env, r, a, { label: me.name, personId: me.id });
    return true;
  },

  "branding.revise": async (ctx: Ctx, a: { id: string; brief: string; files?: string[] }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    staffActs(me, r);
    await revise(ctx.env, r, a, { label: me.name, personId: me.id });
    return true;
  },

  /** The Brand lead allows a third (or later) round of changes, or closes the request. */
  "branding.decideExtra": async (ctx: Ctx, a: { id: string; allow: boolean; note?: string }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    if (!isBrandLead(me)) throw new UserError("Only the Brand lead decides on more rounds of changes.");
    if (r.status !== "open" || r.extra_round !== "asked") throw new UserError("Nothing is waiting for your decision on this request.");
    const note = text(a?.note, 1000) || null;
    if (a?.allow) {
      await run(ctx.env, "UPDATE branding_requests SET rounds = rounds + 1, extra_round = NULL, extra_brief = NULL, extra_files = NULL, updated_at = ? WHERE id = ?", Date.now(), r.id);
      await event(ctx.env, r.id, `Brand lead allowed round ${r.rounds + 1} of changes`, note, me.name);
      await queue(ctx.env, r.id, "changes", { brief: r.extra_brief ?? "", files: JSON.parse(r.extra_files ?? "[]") });
    } else {
      if (!note) throw new UserError("Say why you're closing it, for the requester.");
      await run(
        ctx.env,
        "UPDATE branding_requests SET status = 'closed', extra_round = NULL, closed_at = ?, closed_by = ?, close_note = ?, updated_at = ? WHERE id = ?",
        Date.now(), me.name, note, Date.now(), r.id,
      );
      await event(ctx.env, r.id, "Closed by the Brand lead (no more changes)", note, me.name);
    }
    await audit(ctx.env, { actor: me, action: "branding.decide", target: `${no(r.number)} ${r.title}`, new: a?.allow ? "Allowed another round" : "Closed", note });
    if (r.raised_by) await notify(ctx.env, [r.raised_by], { kind: "branding", title: `${no(r.number)}: the Brand lead ${a?.allow ? "allowed your changes" : "closed the request"}`, link: `#branding:${r.id}` });
    return true;
  },

  /** Branding: try the waiting call to CreateVE again now, and fetch the latest stage. */
  "branding.retry": async (ctx: Ctx, a: { id: string }) => {
    const { me, r } = await staffRow(ctx, a?.id);
    if (!seesAllBranding(me) && r.raised_by !== me.id) throw new UserError("That request isn't one you can see.");
    await flush(ctx.env, r.id);
    const now = await getRow(ctx.env, r.id);
    if (now) await refresh(ctx.env, now).catch(() => false);
    return true;
  },
};

// ---------- VH360 ----------

type VhCtx = { env: Env; vh: Vh };
const vhLabel = (vh: Vh) => `${vh.name} (VH)`;

async function vhRow(ctx: VhCtx, id: unknown) {
  const r = await getRow(ctx.env, id);
  if (!r || r.vh_code !== ctx.vh.dsa_code) throw new UserError("That request isn't one of yours.");
  return r;
}
const vhActs = (r: BrandingRow) => {
  if (r.raised_kind !== "vh") throw new UserError("Your DSA accepts or asks for changes on their own request, from their status page.");
};

export const vhBrandingHandlers = {
  "vh.brandingOptions": async (ctx: VhCtx, _a: Record<string, never>) => options(ctx.env, ["one_vh", "all_vhs"]),

  "vh.brandingList": async (ctx: VhCtx, a: { view?: "open" | "closed" | "all" }) => {
    const v = a?.view ?? "open";
    const rows = await all<BrandingRow>(
      ctx.env,
      `SELECT * FROM branding_requests WHERE vh_code = ? ${v === "open" ? "AND status = 'open'" : v === "closed" ? "AND status <> 'open'" : ""} ORDER BY updated_at DESC LIMIT 200`,
      ctx.vh.dsa_code,
    );
    return { rows: rows.map(summary) };
  },

  "vh.brandingGet": async (ctx: VhCtx, a: { id: string }) => {
    const r = await vhRow(ctx, a?.id);
    return { request: await view(ctx.env, r, false), mine: r.raised_kind === "vh" };
  },

  "vh.brandingCreate": async (ctx: VhCtx, a: Record<string, unknown>) => {
    const f = readForm(a, ["one_vh", "all_vhs"]);
    const r = await insertRequest(ctx.env, f, { kind: "vh", name: ctx.vh.name, email: ctx.vh.email, vhCode: ctx.vh.dsa_code });
    return { id: r.id, no: no(r.number) };
  },

  "vh.brandingAccept": async (ctx: VhCtx, a: { id: string; speed: number; quality: number; comment?: string }) => {
    const r = await vhRow(ctx, a?.id);
    vhActs(r);
    await accept(ctx.env, r, a, { label: vhLabel(ctx.vh), personId: null });
    return true;
  },

  "vh.brandingChanges": async (ctx: VhCtx, a: { id: string; brief: string; files?: string[] }) => {
    const r = await vhRow(ctx, a?.id);
    vhActs(r);
    await askChanges(ctx.env, r, a, { label: vhLabel(ctx.vh), personId: null });
    return true;
  },

  "vh.brandingRevise": async (ctx: VhCtx, a: { id: string; brief: string; files?: string[] }) => {
    const r = await vhRow(ctx, a?.id);
    vhActs(r);
    await revise(ctx.env, r, a, { label: vhLabel(ctx.vh), personId: null });
    return true;
  },
};

// ---------- A DSA, through their VH's help link (no sign-in: the reference is the key) ----------

async function byRef(env: Env, ref: unknown) {
  const r = await one<BrandingRow>(env, "SELECT * FROM branding_requests WHERE ref = ?", normRef(ref));
  if (!r) throw new UserError("No creative request with that reference. Check it and try again.");
  return r;
}
const dsaLabel = (r: BrandingRow) => `${r.dsa_name ?? "the DSA"} (DSA)`;

export const dsaBrandingHandlers = {
  "dsa.brandingOptions": async (env: Env, a: { slug: string }) => {
    const vh = await vhBySlug(env, a?.slug);
    return { vh: { name: vh.name }, ...options(env, ["one_vh"]) };
  },

  "dsa.brandingCreate": async (env: Env, a: Record<string, unknown> & { slug: string }) => {
    const vh = await vhBySlug(env, a?.slug);
    const dsa = dsaDetails(a as Partial<Record<keyof DsaDetails, unknown>>);
    const f = readForm(a, ["one_vh"]);
    const r = await insertRequest(env, f, { kind: "dsa", name: dsa.name, vhCode: vh.dsa_code, dsa });
    return { ref: r.ref! };
  },

  "dsa.brandingStatus": async (env: Env, a: { ref: string }) => view(env, await byRef(env, a?.ref), false),

  "dsa.brandingAccept": async (env: Env, a: { ref: string; speed: number; quality: number; comment?: string }) => {
    const r = await byRef(env, a?.ref);
    await accept(env, r, a, { label: dsaLabel(r), personId: null });
    return view(env, (await getRow(env, r.id))!, false);
  },

  "dsa.brandingChanges": async (env: Env, a: { ref: string; brief: string; files?: string[] }) => {
    const r = await byRef(env, a?.ref);
    await askChanges(env, r, a, { label: dsaLabel(r), personId: null });
    return view(env, (await getRow(env, r.id))!, false);
  },

  "dsa.brandingRevise": async (env: Env, a: { ref: string; brief: string; files?: string[] }) => {
    const r = await byRef(env, a?.ref);
    await revise(env, r, a, { label: dsaLabel(r), personId: null });
    return view(env, (await getRow(env, r.id))!, false);
  },
};

// ---------- The "Tasks for CreateVE" sheet tab ----------

export async function brandingForSheet(env: Env) {
  const rows = await all<BrandingRow & { vh_name: string | null }>(
    env,
    "SELECT b.*, v.name AS vh_name FROM branding_requests b LEFT JOIN vhs v ON v.dsa_code = b.vh_code ORDER BY b.number DESC",
  );
  const pending = new Set((await all<{ request_id: string }>(env, "SELECT DISTINCT request_id FROM branding_outbox")).map((p) => p.request_id));
  return rows.map((r) => ({
    rowId: r.id,
    no: no(r.number),
    raisedAt: r.created_at,
    raisedBy: r.raised_kind === "dsa" ? `${r.dsa_name} (DSA ${r.dsa_code})` : r.raiser_name,
    from: r.raised_kind === "staff" ? (TEAM_LABEL[r.raiser_team as TicketTeam] ?? r.raiser_team ?? "Staff") : r.raised_kind === "vh" ? "VH" : "DSA",
    vh: r.vh_name ?? "",
    title: r.title,
    type: TYPES[r.type] ?? r.type,
    audience: AUDIENCES[r.audience] ?? r.audience,
    createveCode: r.createve_code ?? "",
    stage: r.status === "open" ? (pending.has(r.id) ? "Waiting to send to CreateVE" : r.stage_label) : STATUS_LABEL[r.status],
    deadline: r.deadline,
    deliveredAt: r.delivered_at,
    rounds: r.rounds,
    speed: r.rating_speed,
    quality: r.rating_quality,
    closedAt: r.closed_at,
    updatedAt: r.updated_at,
  }));
}

/** What the screens get, for their types. */
export type BrandingView = Awaited<ReturnType<typeof view>>;
export type BrandingSummary = ReturnType<typeof summary>;
export type BrandingOptions = ReturnType<typeof options>;
