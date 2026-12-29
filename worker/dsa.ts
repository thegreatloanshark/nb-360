/**
 * The DSA desk, run under VH360. DSAs never sign in: they raise a query through their VH's own help link
 * (/h/<code>) and keep its reference, like a flight PNR, to check it, reply and close it later (/dsa or the link).
 * VHs sign in to VH360 (/vh360) and see every query of their DSAs: they reply, raise on a DSA's behalf, close and
 * rate, and answer what CRM asks a DSA. Every DSA query goes to CRM first; staff work them in NB 360 as usual.
 *
 * Two kinds of ticket, both numbered DSAT and keyed by a reference:
 *  - from_team 'dsa' → to_team 'crm': a DSA's query (raised by the DSA, or by their VH for them). The DSA's
 *    side is the raiser side.
 *  - from_team 'crm' → to_team 'dsa': CRM asks a DSA. It lands with the DSA's VH; the DSA's side is the handler
 *    side, and CRM closes it.
 * The DSA and VH never see internal notes (assignments, passing on, escalations) or staff names.
 */
import {
  type Env,
  type TicketRow,
  UserError,
  DSA_PERSON,
  addMessage,
  all,
  detailsOf,
  getTicket,
  link,
  newId,
  notify,
  one,
  run,
  str,
  teamMembers,
  priorityDue,
  reopenTicket,
  setLocation,
} from "./api";
import { REOPEN_DAYS, categoriesFor, categoryLabel, categoryOf, ticketName } from "../src/nb360/ticketRules";
import { audit, calendarFor, loadSettings, type Settings } from "./settings";
import { noticeLowRating, routeNew } from "./routing";
import { outsideIncident, vhIncidents } from "./registers";
import { vhBankSummaries } from "./banks";
import { catalogView } from "./catalog";
import { addWorkingDays, sameDayDue, toMinutes } from "./workTime";

/** When a DSA query raised now is due: same-day types by closing (before the cut-off), the rest after N working days. */
export function dsaDeadline(st: Settings, now: number, category: string) {
  const c = calendarFor(st, "crm");
  return st.dsa.sameDay.includes(category) ? sameDayDue(c, now, toMinutes(st.dsa.cutoff)) : addWorkingDays(c, now, st.dsa.otherDays);
}
/** The answer-by date for each query type if raised now, so the form shows a date and not the rule. */
async function answerBy(env: Env) {
  const st = await loadSettings(env);
  const now = Date.now();
  return Object.fromEntries(categoriesFor("dsa", "crm").map((c) => [c.key, dsaDeadline(st, now, c.key)]));
}
import { attachFiles, checkFiles, filesOf } from "./files";
import type { Vh } from "./vhAuth";

const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
export const refSuffix = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => REF_ALPHABET[x % REF_ALPHABET.length]).join("");
export const normRef = (v: unknown) => str(v).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 40);

export type DsaDetails = { name: string; code: string; mobile: string; email: string; city: string };

/** The DSA's details, as on the NB Referrals form: name as per PAN, DSA code (NBST ID from FastPay), FastPay mobile and email, city. */
export function dsaDetails(a: Partial<Record<keyof DsaDetails, unknown>>): DsaDetails {
  const name = str(a.name).trim().replace(/\s+/g, " ").slice(0, 120);
  const code = str(a.code).trim().toUpperCase().replace(/\s+/g, "").slice(0, 40);
  let mobile = str(a.mobile).replace(/[\s\-().]/g, "");
  if (/^\+91\d{10}$/.test(mobile)) mobile = mobile.slice(3);
  else if (/^0\d{10}$/.test(mobile)) mobile = mobile.slice(1);
  const email = str(a.email).trim().toLowerCase().slice(0, 200);
  const city = str(a.city).trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) throw new UserError("Add the DSA's name as per PAN.");
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) throw new UserError("Add the DSA code: the NBST ID on the FastPay profile page.");
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new UserError("Add the 10-digit mobile number registered on FastPay.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Add the email registered on FastPay.");
  if (!city) throw new UserError("Add the city.");
  return { name, code, mobile, email, city };
}

function query(from: "dsa" | "crm", to: "crm" | "dsa", a: { category?: unknown; otherText?: unknown; subject?: unknown; description?: unknown; details?: unknown }) {
  const category = str(a.category);
  if (!categoriesFor(from, to).some((c) => c.key === category)) throw new UserError("Choose what the query is about.");
  const otherText = str(a.otherText).trim().slice(0, 300);
  if (category === "other" && !otherText) throw new UserError('Describe the issue for "Other".');
  const subject = str(a.subject).trim().slice(0, 200);
  if (!subject) throw new UserError("Add a subject.");
  const description = str(a.description).trim().slice(0, 5000);
  if (!description) throw new UserError("Describe the query.");
  const details = (Array.isArray(a.details) ? a.details : [])
    .slice(0, 20)
    .map((d: { label?: unknown; value?: unknown }) => ({ label: str(d?.label).trim().slice(0, 80), value: str(d?.value).trim().slice(0, 300) }))
    .filter((d) => d.label && d.value);
  return { category, otherText: category === "other" ? otherText : null, subject, description, details };
}

/** Saves a DSAT ticket with the next DSA number and a fresh reference; returns its id and reference. */
export async function insertDsaTicket(
  env: Env,
  t: {
    raisedBy: string;
    from: "dsa" | "crm";
    to: "crm" | "dsa";
    vh: Vh;
    dsa: DsaDetails;
    via: "link" | "vh" | "crm";
    q: ReturnType<typeof query>;
    deadline: number;
    files: unknown;
    uploader: string;
  },
) {
  await checkFiles(env, t.files);
  const now = Date.now();
  const id = newId();
  // The unique index on ref turns a clash into a retry.
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = (await one<{ n: number }>(env, "SELECT MAX(-COALESCE(MIN(number), 0), 0) + 1 AS n FROM tickets"))!.n;
    const ref = `DSAT${String(n).padStart(6, "0")}-${refSuffix()}`;
    const due = priorityDue(await loadSettings(env), t.to === "dsa" ? "crm" : t.to, now, "P2");
    const family = categoryOf(t.from, t.to, t.q.category)?.family ?? null;
    try {
      await run(
        env,
        `INSERT INTO tickets (id, number, ref, raised_by, from_team, to_team, category, other_text, subject, description, details,
           deadline, status, waiting_on, created_at, last_activity_at, dsa_name, dsa_mobile, dsa_email, dsa_code, dsa_city, vh_code, raised_via,
           family, priority, ack_due, first_action_due)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'handler', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'P2', ?, ?)`,
        id, -n, ref, t.raisedBy, t.from, t.to, t.q.category, t.q.otherText, t.q.subject, t.q.description, JSON.stringify(t.q.details),
        t.deadline, now, now, t.dsa.name, t.dsa.mobile, t.dsa.email, t.dsa.code, t.dsa.city, t.vh.dsa_code, t.via,
        family, due.ack, due.first,
      );
    } catch (e) {
      if (/UNIQUE/i.test(String((e as Error).message))) continue;
      throw e;
    }
    await attachFiles(env, id, null, t.files, t.uploader);
    await setLocation(env, id);
    return { id, ref, no: ticketName({ number: -n }) };
  }
  throw new UserError("Couldn't save the query just now. Try again.");
}

/** Which side of the thread the DSA and VH are on. */
const outsideSide = (t: TicketRow) => (t.from_team === "dsa" ? "raiser" : "handler");

async function vhName(env: Env, code: string | null) {
  return code ? ((await one<{ name: string }>(env, "SELECT name FROM vhs WHERE dsa_code = ?", code))?.name ?? null) : null;
}

/**
 * The ticket as the DSA or VH sees it. `as` names who is looking, for labels: the DSA sees "You", "Your VH"
 * and "NoBroker Loans"; the VH sees the DSA's name, "You" and "NoBroker Loans".
 */
export async function outsideView(env: Env, t: TicketRow, as: "dsa" | "vh") {
  const side = outsideSide(t);
  const msgs = await all<{ id: string; side: string; kind: string; body: string; created_at: number; outside_author: string | null }>(
    env,
    "SELECT id, side, kind, body, created_at, outside_author FROM ticket_messages WHERE ticket_id = ? AND kind IN ('message', 'closed', 'resolved', 'reopened') ORDER BY created_at",
    t.id,
  );
  const files = await filesOf(env, t.id);
  const who = (m: { side: string; outside_author: string | null }) => {
    if (m.side !== side) return "nobroker" as const;
    const byVh = m.outside_author?.startsWith("vh:") ?? false;
    if (as === "vh") return byVh ? ("you" as const) : ("dsa" as const);
    return byVh ? ("vh" as const) : ("you" as const);
  };
  const raisedByVh = t.raised_via === "vh";
  const waitingOnOutside = t.status !== "closed" && t.waiting_on === side;
  return {
    ref: t.ref!,
    no: ticketName(t),
    kind: t.from_team === "dsa" ? ("query" as const) : ("ask" as const), // query: the DSA asked; ask: CRM asked the DSA
    subject: t.subject,
    category: t.category === "other" ? `Other: ${t.other_text ?? ""}` : categoryLabel(t.from_team, t.to_team, t.category),
    description: t.description,
    details: detailsOf(t),
    files: files[""] ?? [],
    status: t.status,
    waitingOn: waitingOnOutside ? ("you" as const) : ("nobroker" as const),
    raisedAt: t.created_at,
    raisedBy: t.from_team === "crm" ? ("nobroker" as const) : raisedByVh ? (as === "vh" ? ("you" as const) : ("vh" as const)) : as === "vh" ? ("dsa" as const) : ("you" as const),
    answerBy: t.deadline,
    overdue: t.status === "open" && !waitingOnOutside && t.deadline < Date.now(),
    closedAt: t.closed_at,
    canClose: t.from_team === "dsa" && t.status !== "closed",
    canReopen: t.from_team === "dsa" && t.status === "closed" && !!t.closed_at && Date.now() - t.closed_at < REOPEN_DAYS * 86_400_000,
    rating: t.rating_tat === null ? null : { tat: t.rating_tat, quality: t.rating_quality },
    dsa: { name: t.dsa_name ?? "", code: t.dsa_code ?? "", mobile: t.dsa_mobile ?? "", email: t.dsa_email ?? "", city: t.dsa_city ?? "" },
    vhName: await vhName(env, t.vh_code),
    // A known outage this query is linked to, while it lasts.
    incident: await outsideIncident(env, t),
    messages: msgs.map((m) => ({ from: who(m), kind: m.kind as "message" | "closed" | "resolved" | "reopened", body: m.body, at: m.created_at, files: files[m.id] ?? [] })),
  };
}

/** Who on the NoBroker side should hear about a DSA or VH reply or close. */
async function staffToTell(env: Env, t: TicketRow) {
  if (t.from_team === "crm") return [t.raised_by];
  return t.assignee_id ? [t.assignee_id] : await teamMembers(env, t.to_team);
}

/** A reply from the DSA or VH, on whichever side they are. */
export async function outsideReply(env: Env, t: TicketRow, body: unknown, files: unknown, author: { label: string; outside: string }) {
  if (t.status === "closed") throw new UserError("This query is closed. Reopen it within 7 days, or raise a new one.");
  const text = str(body).trim().slice(0, 5000);
  const hasFiles = Array.isArray(files) && files.length > 0;
  if (!text && !hasFiles) throw new UserError("Write a reply or attach a file.");
  await checkFiles(env, files);
  const side = outsideSide(t);
  const mid = await addMessage(env, t.id, DSA_PERSON, side, "message", text || "(files attached)", author.outside);
  await attachFiles(env, t.id, mid, files, author.outside);
  // A reply from the DSA's side hands the ticket back to NoBroker; on a resolved query it means it isn't fixed yet.
  const backToOpen = side === "raiser" && t.status === "resolved";
  await run(
    env,
    `UPDATE tickets SET waiting_on = ?, last_activity_at = ?${backToOpen ? ", status = 'open'" : ""} WHERE id = ?`,
    side === "raiser" ? "handler" : "raiser",
    Date.now(),
    t.id,
  );
  await notify(env, await staffToTell(env, t), { kind: "ticket.reply", title: `${ticketName(t)}: ${author.label} replied`, link: link(t.id) });
}

/** The DSA or VH closes a DSA's query with the 0–5 ratings. Whoever closes it rates it. */
export async function outsideClose(env: Env, t: TicketRow, a: { tat: unknown; quality: unknown; comment?: unknown }, author: { label: string; outside: string }) {
  if (t.from_team !== "dsa") throw new UserError("NoBroker Loans closes the questions it asks.");
  if (t.status === "closed") throw new UserError("This query is already closed.");
  const tat = Number(a.tat), quality = Number(a.quality);
  for (const s of [tat, quality]) if (!Number.isInteger(s) || s < 0 || s > 5) throw new UserError("Ratings are whole numbers from 0 to 5.");
  const now = Date.now();
  const note = str(a.comment).trim().slice(0, 1000) || null;
  await run(
    env,
    "UPDATE tickets SET status = 'closed', closed_at = ?, last_activity_at = ?, rating_tat = ?, rating_quality = ?, rating_comment = ? WHERE id = ?",
    now, now, tat, quality, note, t.id,
  );
  await addMessage(env, t.id, DSA_PERSON, "raiser", "closed", `Closed by ${author.label}. TAT ${tat}/5, quality of resolution ${quality}/5.${note ? ` "${note}"` : ""}`, author.outside);
  await audit(env, { actorLabel: author.label, action: "ticket.close", ticketId: t.id, target: ticketName(t), old: t.status === "resolved" ? "Resolved" : "Open", new: "Closed", note: `TAT ${tat}/5, quality ${quality}/5` });
  await noticeLowRating(env, t, tat, quality, author.label);
  await notify(env, await staffToTell(env, t), {
    kind: "ticket.closed",
    title: `${ticketName(t)} closed by ${author.label}: TAT ${tat}/5, quality ${quality}/5`,
    link: link(t.id),
  });
}

async function byRef(env: Env, ref: unknown) {
  const r = normRef(ref);
  if (!/^DSAT\d{6}-[A-Z0-9]{6}$/.test(r)) throw new UserError("Check the reference: it looks like DSAT000123-AB7KQM.");
  const t = await one<TicketRow>(env, "SELECT * FROM tickets WHERE ref = ? AND status <> 'deleted'", r);
  if (!t) throw new UserError("No query has this reference. Check it and try again.");
  return t;
}

export async function vhBySlug(env: Env, slug: unknown) {
  const s = str(slug).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
  const vh = s ? await one<Vh>(env, "SELECT * FROM vhs WHERE slug = ? AND active = 1", s) : null;
  if (!vh) throw new UserError("This help link isn't active. Ask your VH for their current link.");
  return vh;
}

const dsaLabel = (t: TicketRow) => `${t.dsa_name ?? "the DSA"} (DSA)`;

// ---------- Public: the DSA's help link and status page (POST /dsa-api/<name>, rate limited) ----------

export const dsaHandlers = {
  /** With a help-link code: the VH it belongs to, for the form. Without: only what the status page needs. */
  "dsa.options": async (env: Env, a: { slug?: string }) => {
    const vh = a?.slug ? await vhBySlug(env, a.slug) : null;
    return {
      vh: vh ? { name: vh.name } : null,
      categories: categoriesFor("dsa", "crm"),
      answerBy: await answerBy(env),
      filesEnabled: !!env.FILES,
    };
  },

  /** The bank catalog (payout conditions per bank and product), on a VH's help link only. */
  "dsa.catalog": async (env: Env, a: { slug?: string }) => {
    const vh = a?.slug ? await vhBySlug(env, a.slug) : null;
    if (!vh) throw new UserError("Open your VH's help link to see the bank catalog.");
    return catalogView(env);
  },

  "dsa.create": async (
    env: Env,
    a: { slug: string; name: string; code: string; mobile: string; email: string; city: string; category: string; otherText?: string; subject: string; description: string; details?: { label: string; value: string }[]; files?: { id: string; claim: string }[] },
  ) => {
    const vh = await vhBySlug(env, a.slug);
    const dsa = dsaDetails(a);
    const q = query("dsa", "crm", a);
    const t = await insertDsaTicket(env, { raisedBy: DSA_PERSON, from: "dsa", to: "crm", vh, dsa, via: "link", q, deadline: dsaDeadline(await loadSettings(env), Date.now(), q.category), files: a.files, uploader: "dsa" });
    await routeNew(env, t.id, `${t.no} from ${dsa.name} (DSA, ${vh.name}'s): ${q.subject}`);
    return { ref: t.ref };
  },

  "dsa.status": async (env: Env, a: { ref: string }) => outsideView(env, await byRef(env, a.ref), "dsa"),

  "dsa.reply": async (env: Env, a: { ref: string; body: string; files?: { id: string; claim: string }[] }) => {
    const t = await byRef(env, a.ref);
    await outsideReply(env, t, a.body, a.files, { label: dsaLabel(t), outside: "dsa" });
    return outsideView(env, (await getTicket(env, t.id))!, "dsa");
  },

  "dsa.close": async (env: Env, a: { ref: string; tat: number; quality: number; comment?: string }) => {
    const t = await byRef(env, a.ref);
    await outsideClose(env, t, a, { label: dsaLabel(t), outside: "dsa" });
    return outsideView(env, (await getTicket(env, t.id))!, "dsa");
  },

  /** Within 7 days of closing, the DSA reopens their query. */
  "dsa.reopen": async (env: Env, a: { ref: string; reason: string }) => {
    const t = await byRef(env, a.ref);
    if (t.from_team !== "dsa") throw new UserError("NoBroker Loans closes the questions it asks.");
    await reopenTicket(env, t, a.reason, { authorId: DSA_PERSON, label: dsaLabel(t), outside: "dsa" });
    return outsideView(env, (await getTicket(env, t.id))!, "dsa");
  },
};

/** May someone holding this reference open this ticket's files? */
export async function refMayView(env: Env, ref: string | null, ticketId: string) {
  if (!ref) return false;
  const t = await one<{ id: string }>(env, "SELECT id FROM tickets WHERE ref = ? AND status <> 'deleted'", normRef(ref));
  return t?.id === ticketId;
}

// ---------- VH360: signed-in VHs (POST /vh-api/<name>) ----------

type VhCtx = { env: Env; vh: Vh };

async function vhTicket(ctx: VhCtx, ref: unknown) {
  const t = await byRef(ctx.env, ref);
  if (t.vh_code !== ctx.vh.dsa_code) throw new UserError("No query of your DSAs has this reference.");
  return t;
}

const vhLabel = (vh: Vh) => `${vh.name} (VH)`;

export const vhHandlers = {
  "vh.me": async ({ env, vh }: VhCtx) => {
    const counts = await one<{ open: number; waiting: number; overdue: number }>(
      env,
      `SELECT SUM(status IN ('open', 'resolved')) AS open,
              SUM(status IN ('open', 'resolved') AND waiting_on = CASE WHEN from_team = 'dsa' THEN 'raiser' ELSE 'handler' END) AS waiting,
              SUM(status = 'open' AND waiting_on <> CASE WHEN from_team = 'dsa' THEN 'raiser' ELSE 'handler' END AND deadline < ?) AS overdue
       FROM tickets WHERE vh_code = ?`,
      Date.now(),
      vh.dsa_code,
    );
    // DSAs this VH has seen before, newest first, to fill in "Raise for a DSA".
    const dsas = await all<{ code: string; name: string; mobile: string; email: string; city: string }>(
      env,
      `SELECT dsa_code AS code, dsa_name AS name, dsa_mobile AS mobile, dsa_email AS email, dsa_city AS city FROM tickets t
       WHERE vh_code = ? AND dsa_code IS NOT NULL
         AND created_at = (SELECT MAX(created_at) FROM tickets u WHERE u.vh_code = t.vh_code AND u.dsa_code = t.dsa_code)
       ORDER BY created_at DESC LIMIT 300`,
      vh.dsa_code,
    );
    return {
      name: vh.name,
      code: vh.dsa_code,
      email: vh.email,
      helpPath: `/h/${vh.slug}`,
      // Open outages (a bank portal, PAN verification): shown as a notice at the top of VH360.
      incidents: await vhIncidents(env),
      // Banking Alliance's short summary per bank, where it has written one.
      banks: await vhBankSummaries(env),
      counts: { open: counts?.open ?? 0, waiting: counts?.waiting ?? 0, overdue: counts?.overdue ?? 0 },
      // DSAs' creative requests waiting for this VH to send on, and creatives shared since the VH last looked.
      branding: await one<{ waiting: number; newCreatives: number }>(
        env,
        `SELECT (SELECT COUNT(*) FROM branding_requests WHERE vh_code = ? AND status = 'open' AND stage = 'vh_review') AS waiting,
                (SELECT COUNT(*) FROM branding_library WHERE at > (SELECT creatives_seen_at FROM vhs WHERE dsa_code = ?)) AS newCreatives`,
        vh.dsa_code, vh.dsa_code,
      ).then((b) => ({ waiting: b?.waiting ?? 0, newCreatives: b?.newCreatives ?? 0 })),
      dsas,
      categories: categoriesFor("dsa", "crm"),
      answerBy: await answerBy(env),
      filesEnabled: !!env.FILES,
    };
  },

  /** The bank catalog: payout conditions per bank and product. */
  "vh.catalog": async ({ env }: VhCtx) => catalogView(env),

  "vh.list": async ({ env, vh }: VhCtx, a: { view?: "waiting" | "open" | "closed" | "all"; search?: string }) => {
    const view = a?.view ?? "open";
    const mine = "CASE WHEN from_team = 'dsa' THEN 'raiser' ELSE 'handler' END";
    const where = ["vh_code = ?"];
    const binds: unknown[] = [vh.dsa_code];
    if (view === "waiting") where.push(`status <> 'closed' AND waiting_on = ${mine}`);
    if (view === "open") where.push("status <> 'closed'");
    if (view === "closed") where.push("status = 'closed'");
    const s = str(a?.search).trim().slice(0, 60);
    if (s) {
      const dsat = /^dsat-?0*(\d+)/i.exec(s);
      if (dsat) {
        where.push("number = ?");
        binds.push(-Number(dsat[1]));
      } else {
        where.push("(subject LIKE ? OR dsa_name LIKE ? OR dsa_code LIKE ? OR dsa_mobile LIKE ?)");
        binds.push(...Array(4).fill(`%${s}%`));
      }
    }
    where.push("status <> 'deleted'");
    const rows = await all<TicketRow>(env, `SELECT * FROM tickets WHERE ${where.join(" AND ")} ORDER BY last_activity_at DESC LIMIT 200`, ...binds);
    const now = Date.now();
    return rows.map((t) => {
      const side = outsideSide(t);
      const waitingOnYou = t.status !== "closed" && t.waiting_on === side;
      return {
        ref: t.ref!,
        no: ticketName(t),
        kind: t.from_team === "dsa" ? ("query" as const) : ("ask" as const),
        subject: t.subject,
        dsaName: t.dsa_name ?? "",
        dsaCode: t.dsa_code ?? "",
        status: t.status,
        waitingOnYou,
        overdue: t.status === "open" && !waitingOnYou && t.deadline < now,
        lastActivity: t.last_activity_at,
        answerBy: t.deadline,
      };
    });
  },

  "vh.get": async (ctx: VhCtx, a: { ref: string }) => outsideView(ctx.env, await vhTicket(ctx, a.ref), "vh"),

  "vh.reply": async (ctx: VhCtx, a: { ref: string; body: string; files?: { id: string; claim: string }[] }) => {
    const t = await vhTicket(ctx, a.ref);
    await outsideReply(ctx.env, t, a.body, a.files, { label: vhLabel(ctx.vh), outside: `vh:${ctx.vh.dsa_code}` });
    return outsideView(ctx.env, (await getTicket(ctx.env, t.id))!, "vh");
  },

  "vh.close": async (ctx: VhCtx, a: { ref: string; tat: number; quality: number; comment?: string }) => {
    const t = await vhTicket(ctx, a.ref);
    await outsideClose(ctx.env, t, a, { label: vhLabel(ctx.vh), outside: `vh:${ctx.vh.dsa_code}` });
    return outsideView(ctx.env, (await getTicket(ctx.env, t.id))!, "vh");
  },

  /** Within 7 days of closing, the VH reopens a DSA's query. */
  "vh.reopen": async (ctx: VhCtx, a: { ref: string; reason: string }) => {
    const t = await vhTicket(ctx, a.ref);
    if (t.from_team !== "dsa") throw new UserError("NoBroker Loans closes the questions it asks.");
    await reopenTicket(ctx.env, t, a.reason, { authorId: DSA_PERSON, label: vhLabel(ctx.vh), outside: `vh:${ctx.vh.dsa_code}` });
    return outsideView(ctx.env, (await getTicket(ctx.env, t.id))!, "vh");
  },

  /** The VH raises a query on a DSA's behalf. */
  "vh.raise": async (
    { env, vh }: VhCtx,
    a: { dsa: Partial<DsaDetails>; category: string; otherText?: string; subject: string; description: string; details?: { label: string; value: string }[]; files?: { id: string; claim: string }[] },
  ) => {
    const dsa = dsaDetails(a?.dsa ?? {});
    const q = query("dsa", "crm", a);
    const t = await insertDsaTicket(env, { raisedBy: DSA_PERSON, from: "dsa", to: "crm", vh, dsa, via: "vh", q, deadline: dsaDeadline(await loadSettings(env), Date.now(), q.category), files: a.files, uploader: `vh:${vh.dsa_code}` });
    await routeNew(env, t.id, `${t.no} from ${vh.name} (VH) for ${dsa.name}: ${q.subject}`);
    return { ref: t.ref };
  },
};

/** May this VH open this ticket's files? */
export async function vhMayView(env: Env, vh: Vh, ticketId: string) {
  const t = await one<{ vh_code: string | null }>(env, "SELECT vh_code FROM tickets WHERE id = ?", ticketId);
  return t?.vh_code === vh.dsa_code;
}

export { query as dsaQuery };
