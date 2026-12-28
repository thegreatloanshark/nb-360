/**
 * Finance emails to DSAs, from the Payouts tab of the NB360 sheet: payout processed, payout on hold, the monthly
 * statement, and the invoice request. NB 360 drafts them; Payouts checks each and presses Send (one or many). The
 * DSA's VH is always copied.
 *
 * - The sheet's Apps Script posts the whole tab to /directory/payouts every 5 minutes (one row per case).
 * - A row that becomes Processed or On hold gets a draft. The first sync only records what's there, so years of old
 *   rows don't all become drafts at once.
 * - Statements and invoice requests are drafted for a month when Payouts asks, one per DSA.
 * - Emails go through Cloudflare Email Service (the EMAIL binding) from FINANCE_FROM_EMAIL. Until both are set up,
 *   drafts can be made and checked but Send says sending isn't set up.
 */
import { type Ctx, type Env, type Person, UserError, all, isAdminOf, newId, one, requireTicketUser, run, str } from "./api";
import { audit } from "./settings";
import { refuse } from "./directory";
import type { TicketTeam } from "../src/nb360/ticketRules";

const IST = 5.5 * 3_600_000;
const text = (v: unknown, max: number) => str(v).trim().replace(/\r\n/g, "\n").slice(0, max);
const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const rs = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
const dayLabel = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "");
const thisMonth = () => new Date(Date.now() + IST).toISOString().slice(0, 7);

export const KINDS = { processed: "Payout processed", on_hold: "Payout on hold", statement: "Monthly statement", invoice_request: "Invoice request" } as const;
type Kind = keyof typeof KINDS;
const STATUSES = { processed: "Processed", on_hold: "On hold", pending: "Pending" } as const;
type PayStatus = keyof typeof STATUSES;
const MAIL_STATUS = { draft: "Draft", sent: "Sent", failed: "Didn't send", discarded: "Discarded" } as const;

// ---------- Who ----------

/** Payouts (its people and admins) and super admins. */
export const canFinance = (p: Person) => !!p.super_admin || p.role === "payouts" || isAdminOf(p, "payouts" as TicketTeam);

async function payouts(ctx: Ctx) {
  const { me } = await requireTicketUser(ctx);
  if (!canFinance(me)) throw new UserError("Finance emails are for the Payouts team.");
  return me;
}

export const sendingReady = (env: Env) => !!(env.EMAIL && env.FINANCE_FROM_EMAIL && EMAIL_RE.test(env.FINANCE_FROM_EMAIL));

// ---------- The Payouts tab ----------

type PayRow = {
  id: string; month: string; dsa_code: string; dsa_name: string; dsa_email: string | null; vh_email: string | null; lan: string; bank: string;
  amount: number; status: PayStatus; paid_date: string | null; utr: string | null; hold_reason: string | null; present: number; first_seen: number; changed_at: number;
};
type InRow = Omit<PayRow, "id" | "present" | "first_seen" | "changed_at">;

function readRow(r: Record<string, unknown>, i: number): InRow {
  const at = `Row ${i + 2}`; // the sheet's header is row 1
  const month = text(r.month, 7);
  if (!isMonth(month)) throw new UserError(`${at}: Month must be a month (YYYY-MM).`);
  const dsa_code = text(r.dsaCode, 40).toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9_-]{3,40}$/.test(dsa_code)) throw new UserError(`${at}: add the DSA code.`);
  const dsa_name = text(r.dsaName, 120);
  if (!dsa_name) throw new UserError(`${at}: add the DSA name.`);
  const dsa_email = text(r.dsaEmail, 200).toLowerCase() || null;
  if (dsa_email && !EMAIL_RE.test(dsa_email)) throw new UserError(`${at}: the DSA email isn't an email address.`);
  const vh_email = text(r.vhEmail, 200).toLowerCase() || null;
  if (vh_email && !EMAIL_RE.test(vh_email)) throw new UserError(`${at}: the VH email isn't an email address.`);
  const lan = text(r.lan, 60).toUpperCase();
  if (!lan) throw new UserError(`${at}: add the LAN.`);
  const bank = text(r.bank, 80);
  if (!bank) throw new UserError(`${at}: add the bank.`);
  const amount = typeof r.amount === "number" ? r.amount : Number(str(r.amount).replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(amount) || amount < 0) throw new UserError(`${at}: Amount must be a number.`);
  const st = text(r.status, 20).toLowerCase().replace(/[\s-]+/g, "_");
  const status = (st === "hold" ? "on_hold" : st) as PayStatus;
  if (!Object.hasOwn(STATUSES, status)) throw new UserError(`${at}: Status must be Processed, On hold or Pending.`);
  const paid_date = text(r.paidDate, 10) || null;
  if (paid_date && !isDate(paid_date)) throw new UserError(`${at}: Paid date must be a date.`);
  const utr = text(r.utr, 60) || null;
  const hold_reason = text(r.holdReason, 500) || null;
  if (status === "processed" && !paid_date) throw new UserError(`${at}: a Processed payout needs its paid date.`);
  if (status === "on_hold" && !hold_reason) throw new UserError(`${at}: an On hold payout needs its hold reason.`);
  return { month, dsa_code, dsa_name, dsa_email, vh_email, lan, bank, amount: Math.round(amount * 100) / 100, status, paid_date, utr, hold_reason };
}

const SAME: (keyof InRow)[] = ["dsa_name", "dsa_email", "vh_email", "bank", "amount", "status", "paid_date", "utr", "hold_reason"];

/** POST /directory/payouts: the Payouts tab, whole, from the sheet's Apps Script. */
export async function payoutsSync(req: Request, env: Env): Promise<Response> {
  const no = await refuse(req, env);
  if (no) return no;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  let rows: InRow[];
  try {
    const b = (await req.json()) as { capturedAt?: unknown; rows?: unknown };
    if (typeof b?.capturedAt !== "number" || !Array.isArray(b.rows)) throw new UserError("Send capturedAt and rows.");
    if (b.rows.length > 50_000) throw new UserError("More than 50,000 rows: split the tab by year.");
    rows = b.rows.map((r, i) => readRow((r ?? {}) as Record<string, unknown>, i));
  } catch (e) {
    return json({ ok: false, error: e instanceof UserError ? e.message : "Bad request." }, 400);
  }
  const seen = new Map<string, number>();
  for (const [i, r] of rows.entries()) {
    const id = `${r.month}|${r.dsa_code}|${r.lan}`;
    if (seen.has(id)) return json({ ok: false, error: `Rows ${seen.get(id)! + 2} and ${i + 2} are the same case (month, DSA code and LAN).` }, 400);
    seen.set(id, i);
  }
  const res = await applyPayouts(env, rows);
  return json({ ok: true, ...res });
}

export async function applyPayouts(env: Env, rows: InRow[], now = Date.now()) {
  const baseline = await one<{ value: number }>(env, "SELECT value FROM sync_state WHERE key = 'payouts_baseline'");
  const old = new Map((await all<PayRow>(env, "SELECT * FROM payout_rows")).map((r) => [r.id, r]));
  const stmts: D1PreparedStatement[] = [];
  const events: { row: PayRow; kind: "processed" | "on_hold" }[] = [];
  let added = 0;
  let changed = 0;
  for (const r of rows) {
    const id = `${r.month}|${r.dsa_code}|${r.lan}`;
    const before = old.get(id);
    old.delete(id);
    if (before && before.present && SAME.every((k) => before[k] === r[k])) continue;
    before ? changed++ : added++;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO payout_rows (id, month, dsa_code, dsa_name, dsa_email, vh_email, lan, bank, amount, status, paid_date, utr, hold_reason, present, first_seen, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET dsa_name = excluded.dsa_name, dsa_email = excluded.dsa_email, vh_email = excluded.vh_email, bank = excluded.bank,
           amount = excluded.amount, status = excluded.status, paid_date = excluded.paid_date, utr = excluded.utr, hold_reason = excluded.hold_reason,
           present = 1, changed_at = excluded.changed_at`,
      ).bind(id, r.month, r.dsa_code, r.dsa_name, r.dsa_email, r.vh_email, r.lan, r.bank, r.amount, r.status, r.paid_date, r.utr, r.hold_reason, now, now),
    );
    const becameProcessed = r.status === "processed" && (before?.status !== "processed" || before.utr !== r.utr || before.paid_date !== r.paid_date);
    const becameHeld = r.status === "on_hold" && (before?.status !== "on_hold" || before.hold_reason !== r.hold_reason);
    if (baseline && (becameProcessed || becameHeld)) {
      events.push({ row: { ...r, id, present: 1, first_seen: before?.first_seen ?? now, changed_at: now }, kind: becameProcessed ? "processed" : "on_hold" });
    }
    if (before && before.status !== r.status) {
      // A draft about the row's earlier state is out of date once the row changes.
      stmts.push(
        env.DB.prepare(
          "UPDATE finance_emails SET status = 'discarded', error = 'The payout changed on the sheet before this was sent.', updated_at = ? WHERE status IN ('draft', 'failed') AND kind IN ('processed', 'on_hold') AND rows = ?",
        ).bind(now, JSON.stringify([id])),
      );
    }
  }
  const gone = [...old.values()].filter((r) => r.present).map((r) => r.id);
  for (const id of gone) stmts.push(env.DB.prepare("UPDATE payout_rows SET present = 0, changed_at = ? WHERE id = ?").bind(now, id));
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  let drafted = 0;
  for (const e of events) if (await draftForRow(env, e.row, e.kind, now)) drafted++;
  await run(env, "INSERT INTO sync_state (key, value) VALUES ('payouts_synced_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", now);
  if (!baseline) await run(env, "INSERT INTO sync_state (key, value) VALUES ('payouts_baseline', ?)", now);
  return { count: rows.length, added, changed, removed: gone.length, drafted, firstSync: !baseline };
}

// ---------- Drafts ----------

const SIGN = "Regards,\nPayouts team\nNoBroker Loans";
const FOOT = "If anything here doesn't match your records, reply to this email or ask your VH to raise it with us in VH360.";
const first = (name: string) => name.split(/\s+/)[0] || name;

function rowLine(r: PayRow) {
  const bits = [`${r.lan} (${r.bank})`, rs(r.amount), STATUSES[r.status]];
  if (r.status === "processed") bits.push(`paid ${dayLabel(r.paid_date)}${r.utr ? `, UTR ${r.utr}` : ""}`);
  if (r.status === "on_hold" && r.hold_reason) bits.push(`reason: ${r.hold_reason}`);
  return `- ${bits.join(" · ")}`;
}

function compose(kind: Kind, rows: PayRow[], month: string) {
  const r = rows[0];
  const hi = `Dear ${first(r.dsa_name)},`;
  if (kind === "processed") {
    return {
      subject: `Payout processed: ${r.lan}, ${r.bank}`,
      body: `${hi}\n\nYour payout for case ${r.lan} (${r.bank}, ${monthLabel(r.month)}) has been processed.\n\nAmount: ${rs(r.amount)}\nPaid on: ${dayLabel(r.paid_date)}${r.utr ? `\nBank reference (UTR): ${r.utr}` : ""}\nDSA code: ${r.dsa_code}\n\n${FOOT}\n\n${SIGN}`,
    };
  }
  if (kind === "on_hold") {
    return {
      subject: `Payout on hold: ${r.lan}, ${r.bank}`,
      body: `${hi}\n\nYour payout for case ${r.lan} (${r.bank}, ${monthLabel(r.month)}) is on hold.\n\nAmount: ${rs(r.amount)}\nReason: ${r.hold_reason}\nDSA code: ${r.dsa_code}\n\nOnce the reason is cleared, we'll release it with the next payout run. Your VH can help with anything we need from you.\n\n${FOOT}\n\n${SIGN}`,
    };
  }
  const total = (s: PayStatus) => rows.filter((x) => x.status === s).reduce((n, x) => n + x.amount, 0);
  const count = (s: PayStatus) => rows.filter((x) => x.status === s).length;
  if (kind === "statement") {
    const lines = (["processed", "on_hold", "pending"] as PayStatus[])
      .filter((s) => count(s))
      .map((s) => `${STATUSES[s]}: ${count(s)} case${count(s) === 1 ? "" : "s"}, ${rs(total(s))}`)
      .join("\n");
    return {
      subject: `Your payout statement for ${monthLabel(month)}`,
      body: `${hi}\n\nHere is your payout statement for ${monthLabel(month)} (DSA code ${r.dsa_code}).\n\n${lines}\n\nCases:\n${rows.map(rowLine).join("\n")}\n\n${FOOT}\n\n${SIGN}`,
    };
  }
  const paid = rows.filter((x) => x.status === "processed");
  return {
    subject: `Invoice needed for ${monthLabel(month)}: ${rs(total("processed"))}`,
    body: `${hi}\n\nPlease send us your invoice for ${monthLabel(month)}.\n\nAmount to invoice: ${rs(total("processed"))}\nCases: ${paid.length}\nDSA code: ${r.dsa_code}\n\n${paid.map(rowLine).join("\n")}\n\nReply to this email with the invoice attached, quoting your DSA code.\n\n${FOOT}\n\n${SIGN}`,
  };
}

/** Upserts the draft for one event or month. False when that email was already sent (or discarded, for a one-off). */
async function upsertDraft(env: Env, kind: Kind, dedupe: string, rows: PayRow[], month: string, now: number) {
  const existing = await one<{ id: string; status: string; edited_by: string | null; error: string | null }>(env, "SELECT id, status, edited_by, error FROM finance_emails WHERE dedupe = ?", dedupe);
  if (existing && existing.status === "sent") return false;
  const { subject, body } = compose(kind, rows, month);
  const r = rows[0];
  const cc = [...new Set(rows.map((x) => x.vh_email).filter(Boolean))][0] ?? null;
  if (existing) {
    // Someone discarded it: it stays discarded. Discarded by NB 360 because the row changed: it comes back.
    if (existing.status === "discarded" && !existing.error && (kind === "processed" || kind === "on_hold")) return false;
    // A draft someone edited keeps their words; only its cases and addresses follow the sheet.
    if (existing.edited_by && existing.status !== "discarded") {
      await run(env, "UPDATE finance_emails SET rows = ?, to_email = COALESCE(to_email, ?), cc_email = COALESCE(cc_email, ?), updated_at = ? WHERE id = ?", JSON.stringify(rows.map((x) => x.id)), r.dsa_email, cc, now, existing.id);
    } else {
      await run(
        env,
        "UPDATE finance_emails SET subject = ?, body = ?, rows = ?, to_email = ?, cc_email = ?, dsa_name = ?, status = 'draft', error = NULL, edited_by = NULL, updated_at = ? WHERE id = ?",
        subject, body, JSON.stringify(rows.map((x) => x.id)), r.dsa_email, cc, r.dsa_name, now, existing.id,
      );
    }
    return true;
  }
  await run(
    env,
    `INSERT INTO finance_emails (id, kind, dedupe, month, dsa_code, dsa_name, to_email, cc_email, subject, body, rows, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    newId(), kind, dedupe, month, r.dsa_code, r.dsa_name, r.dsa_email, cc, subject, body, JSON.stringify(rows.map((x) => x.id)), now, now,
  );
  return true;
}

const draftForRow = (env: Env, row: PayRow, kind: "processed" | "on_hold", now: number) =>
  upsertDraft(env, kind, kind === "processed" ? `processed:${row.id}:${row.utr ?? ""}:${row.paid_date ?? ""}` : `on_hold:${row.id}:${row.hold_reason ?? ""}`, [row], row.month, now);

// ---------- Sending ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function html(body: string) {
  const paras = body
    .split(/\n{2,}/)
    .map((p) => {
      const lines = p.split("\n");
      if (lines.every((l) => l.startsWith("- "))) return `<ul style="padding-left:18px;margin:0 0 14px">${lines.map((l) => `<li style="margin:0 0 4px">${esc(l.slice(2))}</li>`).join("")}</ul>`;
      return `<p style="margin:0 0 14px">${lines.map(esc).join("<br>")}</p>`;
    })
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#1d2433;font-size:14px;line-height:1.5"><div style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px;padding:24px 28px"><div style="font-weight:bold;font-size:15px;margin-bottom:18px;color:#d2232a">NoBroker Loans</div>${paras}</div></body></html>`;
}

type Mail = { id: string; kind: Kind; month: string; dsa_code: string; dsa_name: string; to_email: string | null; cc_email: string | null; subject: string; body: string; rows: string; status: keyof typeof MAIL_STATUS; error: string | null; message_id: string | null; edited_by: string | null; sent_by: string | null; sent_at: number | null; created_at: number; updated_at: number };

async function sendOne(env: Env, m: Mail, me: Person) {
  if (m.status !== "draft" && m.status !== "failed") return { id: m.id, ok: false, error: `It's ${MAIL_STATUS[m.status].toLowerCase()}.` };
  if (!m.to_email) return { id: m.id, ok: false, error: "No DSA email: add it on the sheet or in the draft." };
  const now = Date.now();
  // Claim it first, so two people pressing Send can't send it twice.
  const claimed = await env.DB.prepare("UPDATE finance_emails SET status = 'sent', sent_by = ?, sent_at = ?, error = NULL, updated_at = ? WHERE id = ? AND status IN ('draft', 'failed')").bind(me.name, now, now, m.id).run();
  if (!claimed.meta.changes) return { id: m.id, ok: false, error: "Someone else just sent it." };
  try {
    const res = await env.EMAIL!.send({
      from: { email: env.FINANCE_FROM_EMAIL!, name: env.FINANCE_FROM_NAME || "NoBroker Loans Payouts" },
      to: m.to_email,
      ...(m.cc_email && m.cc_email !== m.to_email ? { cc: m.cc_email } : {}),
      ...(env.FINANCE_REPLY_TO && EMAIL_RE.test(env.FINANCE_REPLY_TO) ? { replyTo: env.FINANCE_REPLY_TO } : {}),
      subject: m.subject,
      text: m.body,
      html: html(m.body),
    });
    await run(env, "UPDATE finance_emails SET message_id = ? WHERE id = ?", res?.messageId ?? null, m.id);
    await audit(env, { actor: me, action: "finance.send", target: `${KINDS[m.kind]} to ${m.dsa_name} (${m.dsa_code})`, new: m.to_email, note: m.subject });
    return { id: m.id, ok: true, error: null };
  } catch (e) {
    const err = e as Error & { code?: string };
    const why = SEND_ERRORS[err.code ?? ""] ?? `It didn't send (${err.code ?? err.message}).`;
    await run(env, "UPDATE finance_emails SET status = 'failed', error = ?, sent_by = NULL, sent_at = NULL, updated_at = ? WHERE id = ?", why.slice(0, 500), Date.now(), m.id);
    return { id: m.id, ok: false, error: why };
  }
}

const SEND_ERRORS: Record<string, string> = {
  E_SENDER_NOT_VERIFIED: "The sender address isn't allowed. Check FINANCE_FROM_EMAIL.",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender's domain isn't set up for sending in Cloudflare.",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "The sender's domain isn't set up for sending in Cloudflare.",
  E_EMAIL_SENDING_NOT_READY: "Cloudflare is still setting up the sender's domain. Try again later.",
  E_RECIPIENT_NOT_ALLOWED: "Cloudflare won't send to this address yet (the account can only send to verified addresses).",
  E_RECIPIENT_PLAN_RESTRICTED: "Cloudflare's plan only allows sending to verified addresses. The Workers Paid plan lifts this.",
  E_RECIPIENT_SUPPRESSED: "This address bounced or complained before, so Cloudflare won't send to it.",
  E_DAILY_LIMIT_EXCEEDED: "Today's sending limit is reached. Try again tomorrow.",
  E_RATE_LIMIT_EXCEEDED: "Too many emails at once. Try again in a minute.",
  E_VALIDATION_ERROR: "An address or the email itself isn't valid.",
  E_DELIVERY_FAILED: "The DSA's mail server refused it.",
};

// ---------- Views ----------

function mailView(m: Mail) {
  return {
    id: m.id,
    kind: m.kind,
    kindLabel: KINDS[m.kind],
    month: m.month,
    monthLabel: monthLabel(m.month),
    dsaCode: m.dsa_code,
    dsaName: m.dsa_name,
    to: m.to_email,
    cc: m.cc_email,
    subject: m.subject,
    body: m.body,
    status: m.status,
    statusLabel: MAIL_STATUS[m.status],
    error: m.error,
    edited: !!m.edited_by,
    editedBy: m.edited_by,
    sentBy: m.sent_by,
    sentAt: m.sent_at,
    caseCount: (JSON.parse(m.rows) as string[]).length,
    createdAt: m.created_at,
    updatedAt: m.updated_at,
  };
}

async function getMail(env: Env, id: unknown) {
  const m = await one<Mail>(env, "SELECT * FROM finance_emails WHERE id = ?", str(id));
  if (!m) throw new UserError("That email isn't there any more.");
  return m;
}

export const financeHandlers = {
  "finance.overview": async (ctx: Ctx, _a: Record<string, never>) => {
    await payouts(ctx);
    const synced = await one<{ value: number }>(ctx.env, "SELECT value FROM sync_state WHERE key = 'payouts_synced_at'");
    const counts = await all<{ status: string; n: number }>(ctx.env, "SELECT status, COUNT(*) AS n FROM finance_emails GROUP BY status");
    const months = (await all<{ month: string }>(ctx.env, "SELECT DISTINCT month FROM payout_rows WHERE present = 1 ORDER BY month DESC LIMIT 24")).map((m) => ({ code: m.month, label: monthLabel(m.month) }));
    const rows = await one<{ n: number }>(ctx.env, "SELECT COUNT(*) AS n FROM payout_rows WHERE present = 1");
    return {
      syncedAt: synced?.value ?? null,
      payoutRows: rows?.n ?? 0,
      months,
      thisMonth: thisMonth(),
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<Record<keyof typeof MAIL_STATUS, number>>,
      sending: { ready: sendingReady(ctx.env), from: ctx.env.FINANCE_FROM_EMAIL ?? null, replyTo: ctx.env.FINANCE_REPLY_TO ?? null },
      kinds: Object.entries(KINDS).map(([code, label]) => ({ code, label })),
      statuses: Object.entries(MAIL_STATUS).map(([code, label]) => ({ code, label })),
    };
  },

  "finance.list": async (ctx: Ctx, a: { status?: string; kind?: string; month?: string; search?: string }) => {
    await payouts(ctx);
    const where: string[] = [];
    const binds: unknown[] = [];
    const status = str(a?.status) || "draft";
    if (status !== "all") {
      if (!Object.hasOwn(MAIL_STATUS, status)) throw new UserError("Unknown status.");
      where.push("status = ?");
      binds.push(status);
    }
    if (a?.kind) {
      if (!Object.hasOwn(KINDS, a.kind)) throw new UserError("Unknown kind of email.");
      where.push("kind = ?");
      binds.push(a.kind);
    }
    if (a?.month) {
      if (!isMonth(a.month)) throw new UserError("Choose a month.");
      where.push("month = ?");
      binds.push(a.month);
    }
    const q = text(a?.search, 60);
    if (q) {
      where.push("(dsa_name LIKE ? OR dsa_code LIKE ? OR subject LIKE ? OR COALESCE(to_email, '') LIKE ?)");
      binds.push(`%${q}%`, `%${q.toUpperCase()}%`, `%${q}%`, `%${q.toLowerCase()}%`);
    }
    const rows = await all<Mail>(ctx.env, `SELECT * FROM finance_emails ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${status === "sent" ? "sent_at" : "updated_at"} DESC LIMIT 300`, ...binds);
    return { rows: rows.map(mailView) };
  },

  "finance.get": async (ctx: Ctx, a: { id: string }) => {
    await payouts(ctx);
    const m = await getMail(ctx.env, a?.id);
    const ids = JSON.parse(m.rows) as string[];
    const cases = ids.length ? await all<PayRow>(ctx.env, `SELECT * FROM payout_rows WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY lan`, ...ids) : [];
    return {
      email: mailView(m),
      html: html(m.body),
      cases: cases.map((c) => ({ lan: c.lan, bank: c.bank, amount: c.amount, status: STATUSES[c.status], paidDate: c.paid_date, utr: c.utr, holdReason: c.hold_reason, onSheet: !!c.present })),
      sendingReady: sendingReady(ctx.env),
    };
  },

  "finance.save": async (ctx: Ctx, a: { id: string; to: string; cc?: string; subject: string; body: string }) => {
    const me = await payouts(ctx);
    const m = await getMail(ctx.env, a?.id);
    if (m.status === "sent") throw new UserError("It has been sent; it can't be changed.");
    const to = text(a?.to, 200).toLowerCase();
    if (!EMAIL_RE.test(to)) throw new UserError("Add the DSA's email address.");
    const cc = text(a?.cc, 200).toLowerCase() || null;
    if (cc && !EMAIL_RE.test(cc)) throw new UserError("The copy (VH) address isn't an email address.");
    const subject = text(a?.subject, 200);
    const body = text(a?.body, 20_000);
    if (!subject || !body) throw new UserError("Add a subject and the email.");
    await run(ctx.env, "UPDATE finance_emails SET to_email = ?, cc_email = ?, subject = ?, body = ?, edited_by = ?, status = CASE WHEN status = 'failed' THEN 'draft' ELSE status END, updated_at = ? WHERE id = ?", to, cc, subject, body, me.name, Date.now(), m.id);
    return true;
  },

  "finance.discard": async (ctx: Ctx, a: { ids: string[]; restore?: boolean }) => {
    const me = await payouts(ctx);
    const ids = (Array.isArray(a?.ids) ? a.ids : []).map(str).filter(Boolean).slice(0, 200);
    if (!ids.length) throw new UserError("Choose the emails.");
    const from = a?.restore ? "'discarded'" : "'draft', 'failed'";
    const res = await ctx.env.DB.prepare(`UPDATE finance_emails SET status = ?, error = NULL, updated_at = ? WHERE id IN (${ids.map(() => "?").join(",")}) AND status IN (${from})`)
      .bind(a?.restore ? "draft" : "discarded", Date.now(), ...ids)
      .run();
    if (res.meta.changes) await audit(ctx.env, { actor: me, action: a?.restore ? "finance.restore" : "finance.discard", target: `${res.meta.changes} finance email(s)` });
    return { changed: res.meta.changes };
  },

  /** Drafts this month's statements, or invoice requests, one per DSA. Refreshes drafts not yet sent. */
  "finance.draftMonth": async (ctx: Ctx, a: { month: string; kind: "statement" | "invoice_request" }) => {
    await payouts(ctx);
    if (!isMonth(str(a?.month))) throw new UserError("Choose a month.");
    if (a.kind !== "statement" && a.kind !== "invoice_request") throw new UserError("Choose statements or invoice requests.");
    const rows = await all<PayRow>(ctx.env, `SELECT * FROM payout_rows WHERE month = ? AND present = 1 ${a.kind === "invoice_request" ? "AND status = 'processed'" : ""} ORDER BY dsa_code, lan`, a.month);
    if (!rows.length) throw new UserError(a.kind === "invoice_request" ? `No processed payouts for ${monthLabel(a.month)} on the sheet.` : `No payouts for ${monthLabel(a.month)} on the sheet.`);
    const byDsa = new Map<string, PayRow[]>();
    for (const r of rows) byDsa.set(r.dsa_code, [...(byDsa.get(r.dsa_code) ?? []), r]);
    let drafted = 0;
    let alreadySent = 0;
    const now = Date.now();
    for (const [code, list] of byDsa) {
      if (await upsertDraft(ctx.env, a.kind, `${a.kind}:${a.month}:${code}`, list, a.month, now)) drafted++;
      else alreadySent++;
    }
    const noEmail = [...byDsa.values()].filter((l) => !l[0].dsa_email).length;
    return { drafted, alreadySent, noEmail, dsas: byDsa.size };
  },

  "finance.send": async (ctx: Ctx, a: { ids: string[] }) => {
    const me = await payouts(ctx);
    if (!sendingReady(ctx.env)) throw new UserError("Email sending isn't set up yet. Drafts are kept until it is.");
    const ids = [...new Set((Array.isArray(a?.ids) ? a.ids : []).map(str).filter(Boolean))];
    if (!ids.length) throw new UserError("Choose the emails to send.");
    if (ids.length > 50) throw new UserError("Send at most 50 at a time.");
    const results = [];
    for (const id of ids) {
      const m = await one<Mail>(ctx.env, "SELECT * FROM finance_emails WHERE id = ?", id);
      results.push(m ? await sendOne(ctx.env, m, me) : { id, ok: false, error: "Not found." });
    }
    return { sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok), results };
  },

  /** The Payouts tab as NB 360 last read it, for checking. */
  "finance.payouts": async (ctx: Ctx, a: { month?: string; search?: string }) => {
    await payouts(ctx);
    const month = isMonth(str(a?.month)) ? a.month! : null;
    const q = text(a?.search, 60).toUpperCase();
    const rows = await all<PayRow>(
      ctx.env,
      `SELECT * FROM payout_rows WHERE present = 1 ${month ? "AND month = ?" : ""} ${q ? "AND (UPPER(dsa_name) LIKE ? OR dsa_code LIKE ? OR lan LIKE ? OR UPPER(bank) LIKE ?)" : ""} ORDER BY month DESC, dsa_code, lan LIMIT 500`,
      ...(month ? [month] : []),
      ...(q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : []),
    );
    return {
      rows: rows.map((r) => ({ id: r.id, month: r.month, dsaCode: r.dsa_code, dsaName: r.dsa_name, dsaEmail: r.dsa_email, vhEmail: r.vh_email, lan: r.lan, bank: r.bank, amount: r.amount, status: STATUSES[r.status], paidDate: r.paid_date, utr: r.utr, holdReason: r.hold_reason })),
    };
  },
};
