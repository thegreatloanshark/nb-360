/**
 * The bank rules library and the Collections invoice and receipt tracker.
 *
 * - Bank rules: one page per bank, kept by Banking Alliance: the payout grid, caps, eligibility and conditions,
 *   documents and contacts. Every staff member reads it. Each save is a dated version with a note on what changed,
 *   and CRM and Payouts are told. VHs see only the bank's short VH summary, in VH360.
 * - Collections tracker: one row per bank per month: the invoice, what was received, the MIS cases it covers and a
 *   status with a note. Collections and Banking Alliance keep it; Payouts and the oversight roles read it. It copies
 *   to the sheet.
 */
import { type Ctx, type Env, type Person, UserError, adminTeams, all, canSeeAll, newId, notify, one, requireTicketUser, run, str, teamMembers } from "./api";
import { bankKey } from "./routing";
import type { TicketTeam } from "../src/nb360/ticketRules";

const IST = 5.5 * 3_600_000;
const today = (now = Date.now()) => new Date(now + IST).toISOString().slice(0, 10);
const text = (v: unknown, max: number) => str(v).trim().slice(0, max);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const lanKey = (s: string) => s.trim().toUpperCase();

// ---------- Who may do what ----------

const LIBRARY_TEAMS: TicketTeam[] = ["banking_alliance"];
const TRACKER_EDIT: TicketTeam[] = ["collections", "banking_alliance"];
const TRACKER_READ: TicketTeam[] = [...TRACKER_EDIT, "payouts"];
const has = (p: Person, teams: TicketTeam[]) => teams.includes(p.role as TicketTeam) || adminTeams(p).some((t) => teams.includes(t));

/** Banking Alliance (and its admins, and super admins) keeps the bank rules library. */
export const canEditBanks = (p: Person) => !!p.super_admin || has(p, LIBRARY_TEAMS);
/** Collections and Banking Alliance keep the tracker. */
export const canEditTracker = (p: Person) => !!p.super_admin || has(p, TRACKER_EDIT);
/** Payouts and the oversight roles (City Ops, Program Management, BFA, Leadership) read it too. CRM doesn't. */
export const canReadTracker = (p: Person) => canEditTracker(p) || has(p, TRACKER_READ) || canSeeAll(p) || p.role === "city_ops";

async function staff(ctx: Ctx) {
  return requireTicketUser(ctx);
}

// ---------- Bank rules library ----------

type GridRow = { product: string; condition: string; rate: string; note: string };
type Contact = { name: string; role: string; phone: string; email: string };
export type BankPageRow = {
  id: string; bank: string; bank_key: string; version: number; payout_grid: string; caps: string; eligibility: string; conditions: string;
  documents: string; contacts: string; vh_summary: string; active: number; created_by: string; updated_by: string; created_at: number; updated_at: number;
};
type Content = { bank: string; payoutGrid: GridRow[]; caps: string; eligibility: string; conditions: string; documents: string; contacts: Contact[]; vhSummary: string };

/** The parts of a page, in order, with their labels: used to say what changed between versions. */
const SECTIONS: [keyof Content, string][] = [
  ["bank", "Bank name"],
  ["payoutGrid", "Payout grid"],
  ["caps", "Caps"],
  ["eligibility", "Eligibility"],
  ["conditions", "Conditions"],
  ["documents", "Documents"],
  ["contacts", "Contacts"],
  ["vhSummary", "VH summary"],
];

const parseJson = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
const contentOf = (p: BankPageRow): Content => ({
  bank: p.bank,
  payoutGrid: parseJson<GridRow[]>(p.payout_grid, []),
  caps: p.caps,
  eligibility: p.eligibility,
  conditions: p.conditions,
  documents: p.documents,
  contacts: parseJson<Contact[]>(p.contacts, []),
  vhSummary: p.vh_summary,
});
const changedSections = (a: Content | null, b: Content) =>
  SECTIONS.filter(([k]) => !a || JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(([, label]) => label);

function cleanGrid(v: unknown): GridRow[] {
  const rows = Array.isArray(v) ? v : [];
  if (rows.length > 60) throw new UserError("The payout grid can have up to 60 rows.");
  return rows
    .map((r) => ({ product: text(r?.product, 80), condition: text(r?.condition, 200), rate: text(r?.rate, 40), note: text(r?.note, 300) }))
    .filter((r) => r.product || r.condition || r.rate || r.note)
    .map((r) => {
      if (!r.product || !r.rate) throw new UserError("Each payout grid row needs a product and a rate.");
      return r;
    });
}
function cleanContacts(v: unknown): Contact[] {
  const rows = Array.isArray(v) ? v : [];
  if (rows.length > 30) throw new UserError("A bank page can have up to 30 contacts.");
  return rows
    .map((r) => ({ name: text(r?.name, 80), role: text(r?.role, 80), phone: text(r?.phone, 30), email: text(r?.email, 120) }))
    .filter((r) => r.name || r.role || r.phone || r.email)
    .map((r) => {
      if (!r.name) throw new UserError("Each contact needs a name.");
      if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw new UserError(`Check ${r.name}'s email address.`);
      return r;
    });
}

const PAGE_SELECT = `SELECT b.*, u.name AS editor FROM bank_pages b LEFT JOIN people u ON u.id = b.updated_by`;
function pageView(p: BankPageRow & { editor?: string | null }) {
  const c = contentOf(p);
  return {
    _id: p.id,
    ...c,
    version: p.version,
    active: !!p.active,
    updatedAt: p.updated_at,
    updatedBy: p.editor ?? "NB 360",
    rows: c.payoutGrid.length,
  };
}

/** The bank page for a ticket's bank, if there is one. */
export async function bankPageFor(env: Env, bank: string | null | undefined) {
  const short = (k: string) => k.replace(/ bank$/, "");
  const key = short(bankKey(bank));
  if (!key) return null;
  const pages = await all<{ id: string; bank: string; bank_key: string; version: number; updated_at: number }>(
    env,
    "SELECT id, bank, bank_key, version, updated_at FROM bank_pages WHERE active = 1",
  );
  const p = pages.find((x) => short(x.bank_key) === key);
  return p ? { _id: p.id, bank: p.bank, version: p.version, updatedAt: p.updated_at } : null;
}

/** VH360: each bank's short summary, where Banking Alliance has written one. */
export async function vhBankSummaries(env: Env) {
  const rows = await all<{ bank: string; vh_summary: string; updated_at: number }>(
    env,
    "SELECT bank, vh_summary, updated_at FROM bank_pages WHERE active = 1 AND TRIM(vh_summary) <> '' ORDER BY bank COLLATE NOCASE",
  );
  return rows.map((r) => ({ bank: r.bank, summary: r.vh_summary, updatedAt: r.updated_at }));
}

// ---------- Collections tracker ----------

export const TRACKER_STATUS = { not_raised: "Invoice not raised", raised: "Invoice raised", part_received: "Part received", received: "Received" } as const;
type TrackerStatus = keyof typeof TRACKER_STATUS;
export type TrackerRow = {
  id: string; bank: string; bank_key: string; month: string; invoice_no: string | null; invoice_date: string | null; invoice_amount: number | null;
  received_amount: number | null; received_date: string | null; bank_ref: string | null; lans: string; status: TrackerStatus; note: string;
  created_by: string; updated_by: string; created_at: number; updated_at: number;
};
const TRACKER_SELECT = "SELECT c.*, u.name AS editor FROM collections_tracker c LEFT JOIN people u ON u.id = c.updated_by";
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
export function trackerView(r: TrackerRow & { editor?: string | null }) {
  const lans = parseJson<string[]>(r.lans, []);
  const outstanding = r.invoice_amount == null ? null : Math.round((r.invoice_amount - (r.received_amount ?? 0)) * 100) / 100;
  // An invoice that has been out for over 45 days and isn't fully received is flagged.
  const overdue = r.status !== "received" && !!r.invoice_date && Date.parse(today()) - Date.parse(r.invoice_date) > 45 * 86_400_000;
  return {
    _id: r.id,
    bank: r.bank,
    month: r.month,
    monthLabel: monthLabel(r.month),
    invoiceNo: r.invoice_no,
    invoiceDate: r.invoice_date,
    invoiceAmount: r.invoice_amount,
    receivedAmount: r.received_amount,
    receivedDate: r.received_date,
    bankRef: r.bank_ref,
    outstanding,
    lans,
    status: r.status,
    statusLabel: TRACKER_STATUS[r.status] ?? r.status,
    note: r.note,
    overdue,
    updatedAt: r.updated_at,
    updatedBy: r.editor ?? "NB 360",
  };
}
const money = (v: unknown, what: string) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`${what}: enter a number of rupees.`);
  return Math.round(n * 100) / 100;
};
const pastDate = (v: unknown, what: string) => {
  const s = text(v, 10);
  if (!s) return null;
  if (!isDate(s)) throw new UserError(`${what}: pick a date.`);
  if (s > today()) throw new UserError(`${what} can't be in the future.`);
  return s;
};
const lansOf = (v: unknown) => {
  const list = (Array.isArray(v) ? v.map(str) : str(v).split(/[\s,;]+/)).map(lanKey).filter(Boolean);
  const uniq = [...new Set(list)];
  if (uniq.some((l) => l.length > 40)) throw new UserError("A LAN can be up to 40 characters.");
  if (uniq.length > 2000) throw new UserError("One row can cover up to 2,000 LANs.");
  return uniq;
};

/** Tracker rows that cover a LAN, for the ticket panel. */
export async function trackerForLan(env: Env, lan: string | null | undefined) {
  const key = lanKey(lan ?? "");
  if (!key) return [];
  const rows = await all<TrackerRow & { editor: string | null }>(
    env,
    `${TRACKER_SELECT} WHERE EXISTS (SELECT 1 FROM json_each(c.lans) j WHERE j.value = ?) ORDER BY c.month DESC LIMIT 5`,
    key,
  );
  return rows.map(trackerView);
}

/** For the sheet: every tracker row. */
export async function trackerForSheet(env: Env) {
  const rows = await all<TrackerRow & { editor: string | null }>(env, `${TRACKER_SELECT} ORDER BY c.month DESC, c.bank COLLATE NOCASE`);
  return rows.map((r) => {
    const v = trackerView(r);
    return {
      rowId: r.id, bank: v.bank, month: v.month, invoiceNo: v.invoiceNo, invoiceDate: v.invoiceDate, invoiceAmount: v.invoiceAmount, receivedAmount: v.receivedAmount,
      receivedDate: v.receivedDate, bankRef: v.bankRef, outstanding: v.outstanding, status: v.statusLabel, cases: v.lans.length, lans: v.lans.join(", "),
      note: v.note, updatedBy: v.updatedBy, updatedAt: v.updatedAt,
    };
  });
}

async function trackerLog(env: Env, rowId: string, authorId: string, action: string, body = "") {
  await run(env, "INSERT INTO register_log (id, kind, row_id, author_id, action, body, created_at) VALUES (?, 'tracker', ?, ?, ?, ?, ?)", newId(), rowId, authorId, action, body, Date.now());
}

// ---------- Handlers ----------

export const bankHandlers = {
  "banks.list": async (ctx: Ctx, a: { search?: string; inactive?: boolean }) => {
    const { me } = await staff(ctx);
    const q = text(a?.search, 60).toLowerCase();
    const rows = await all<BankPageRow & { editor: string | null }>(
      ctx.env,
      `${PAGE_SELECT} ${a?.inactive ? "" : "WHERE b.active = 1"} ORDER BY b.bank COLLATE NOCASE`,
    );
    const list = rows.map(pageView).filter((p) => !q || JSON.stringify([p.bank, p.payoutGrid, p.caps, p.eligibility, p.conditions, p.documents]).toLowerCase().includes(q));
    return { rows: list.map(({ payoutGrid, contacts, caps, eligibility, conditions, documents, ...p }) => ({ ...p, products: [...new Set(payoutGrid.map((g) => g.product))] })), canEdit: canEditBanks(me) };
  },

  "banks.get": async (ctx: Ctx, a: { id: string; version?: number }) => {
    const { me } = await staff(ctx);
    const p = await one<BankPageRow & { editor: string | null }>(ctx.env, `${PAGE_SELECT} WHERE b.id = ?`, str(a?.id));
    if (!p) return null;
    const versions = await all<{ id: string; version: number; snapshot: string; note: string; created_at: number; name: string | null }>(
      ctx.env,
      "SELECT v.id, v.version, v.snapshot, v.note, v.created_at, u.name FROM bank_page_versions v LEFT JOIN people u ON u.id = v.edited_by WHERE v.page_id = ? ORDER BY v.version DESC",
      p.id,
    );
    const snaps = versions.map((v) => parseJson<Content>(v.snapshot, contentOf(p)));
    const history = versions.map((v, i) => ({
      version: v.version,
      note: v.note,
      at: v.created_at,
      by: v.name ?? "NB 360",
      changed: changedSections(snaps[i + 1] ?? null, snaps[i]),
    }));
    const want = Number(a?.version);
    const old = Number.isInteger(want) && want !== p.version ? versions.findIndex((v) => v.version === want) : -1;
    const shown = old >= 0 ? { ...pageView(p), ...snaps[old], version: want, updatedAt: versions[old].created_at, updatedBy: versions[old].name ?? "NB 360" } : pageView(p);
    return { page: shown, current: p.version, viewingOld: old >= 0, history, canEdit: canEditBanks(me) };
  },

  "banks.save": async (
    ctx: Ctx,
    a: { id?: string; bank: string; payoutGrid?: unknown; caps?: string; eligibility?: string; conditions?: string; documents?: string; contacts?: unknown; vhSummary?: string; note: string; baseVersion?: number },
  ) => {
    const { me } = await staff(ctx);
    if (!canEditBanks(me)) throw new UserError("Banking Alliance keeps the bank rules library.");
    const bank = text(a?.bank, 60).replace(/\s+/g, " ");
    if (!bank) throw new UserError("Enter the bank's name.");
    const key = bankKey(bank);
    const note = text(a?.note, 300);
    const c: Content = {
      bank,
      payoutGrid: cleanGrid(a?.payoutGrid),
      caps: text(a?.caps, 4000),
      eligibility: text(a?.eligibility, 6000),
      conditions: text(a?.conditions, 6000),
      documents: text(a?.documents, 4000),
      contacts: cleanContacts(a?.contacts),
      vhSummary: text(a?.vhSummary, 600),
    };
    const now = Date.now();
    const env = ctx.env;
    const clash = await one<{ id: string; bank: string }>(env, "SELECT id, bank FROM bank_pages WHERE bank_key = ?", key);
    let id = str(a?.id);
    let version = 1;
    let changed: string[];
    if (id) {
      const p = await one<BankPageRow>(env, "SELECT * FROM bank_pages WHERE id = ?", id);
      if (!p) throw new UserError("Bank page not found.");
      if (clash && clash.id !== id) throw new UserError(`There's already a page for ${clash.bank}.`);
      if (a?.baseVersion !== undefined && Number(a.baseVersion) !== p.version)
        throw new UserError(`Someone saved version ${p.version} of this page while you were editing. Reload it and make your change again.`);
      changed = changedSections(contentOf(p), c);
      if (!changed.length) throw new UserError("Nothing has changed.");
      if (!note) throw new UserError("Say what changed, so CRM and Payouts know what to look at.");
      version = p.version + 1;
      await run(
        env,
        "UPDATE bank_pages SET bank = ?, bank_key = ?, version = ?, payout_grid = ?, caps = ?, eligibility = ?, conditions = ?, documents = ?, contacts = ?, vh_summary = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        c.bank, key, version, JSON.stringify(c.payoutGrid), c.caps, c.eligibility, c.conditions, c.documents, JSON.stringify(c.contacts), c.vhSummary, me.id, now, id,
      );
    } else {
      if (clash) throw new UserError(`There's already a page for ${clash.bank}.`);
      id = newId();
      changed = [];
      await run(
        env,
        "INSERT INTO bank_pages (id, bank, bank_key, version, payout_grid, caps, eligibility, conditions, documents, contacts, vh_summary, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id, c.bank, key, JSON.stringify(c.payoutGrid), c.caps, c.eligibility, c.conditions, c.documents, JSON.stringify(c.contacts), c.vhSummary, me.id, me.id, now, now,
      );
    }
    await run(
      env,
      "INSERT INTO bank_page_versions (id, page_id, version, snapshot, note, edited_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      newId(), id, version, JSON.stringify(c), note || "First version", me.id, now,
    );
    const told = [...(await teamMembers(env, "crm")), ...(await teamMembers(env, "payouts"))].filter((p) => p !== me.id);
    await notify(env, told, {
      kind: "bank.updated",
      title: version === 1 ? `Bank rules added for ${bank}` : `Bank rules for ${bank} updated (version ${version}): ${changed.join(", ")}${note ? `. ${note}` : ""}`,
      link: `#banks:${id}`,
    });
    return { id, version };
  },

  "banks.setActive": async (ctx: Ctx, a: { id: string; active: boolean; note: string }) => {
    const { me } = await staff(ctx);
    if (!canEditBanks(me)) throw new UserError("Banking Alliance keeps the bank rules library.");
    const p = await one<BankPageRow>(ctx.env, "SELECT * FROM bank_pages WHERE id = ?", str(a?.id));
    if (!p) throw new UserError("Bank page not found.");
    const note = text(a?.note, 300);
    if (!a.active && !note) throw new UserError("Say why this bank's page is being archived.");
    await run(ctx.env, "UPDATE bank_pages SET active = ?, updated_by = ?, updated_at = ? WHERE id = ?", a.active ? 1 : 0, me.id, Date.now(), p.id);
    return null;
  },

  "tracker.list": async (ctx: Ctx, a: { month?: string; bank?: string; view?: "open" | "all"; search?: string }) => {
    const { me } = await staff(ctx);
    if (!canReadTracker(me)) throw new UserError("The Collections tracker is for Collections, Banking Alliance, Payouts and the teams that oversee them.");
    const where: string[] = [];
    const args: unknown[] = [];
    const month = text(a?.month, 7);
    if (month) {
      if (!isMonth(month)) throw new UserError("Pick a month.");
      where.push("c.month = ?");
      args.push(month);
    }
    const bank = bankKey(a?.bank);
    if (bank) (where.push("c.bank_key = ?"), args.push(bank));
    if (a?.view === "open") where.push("c.status <> 'received'");
    const q = text(a?.search, 60);
    if (q) {
      where.push("(c.bank LIKE ? OR c.invoice_no LIKE ? OR c.bank_ref LIKE ? OR EXISTS (SELECT 1 FROM json_each(c.lans) j WHERE j.value = ?))");
      args.push(`%${q}%`, `%${q}%`, `%${q}%`, lanKey(q));
    }
    const rows = (
      await all<TrackerRow & { editor: string | null }>(
        ctx.env,
        `${TRACKER_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY c.month DESC, c.bank COLLATE NOCASE LIMIT 500`,
        ...args,
      )
    ).map(trackerView);
    const sum = (f: (r: (typeof rows)[number]) => number | null) => Math.round(rows.reduce((s, r) => s + (f(r) ?? 0), 0) * 100) / 100;
    const banks = await all<{ bank: string }>(ctx.env, "SELECT bank FROM collections_tracker GROUP BY bank_key ORDER BY bank COLLATE NOCASE");
    const months = await all<{ month: string }>(ctx.env, "SELECT DISTINCT month FROM collections_tracker ORDER BY month DESC LIMIT 36");
    return {
      rows,
      summary: {
        invoiced: sum((r) => r.invoiceAmount),
        received: sum((r) => r.receivedAmount),
        outstanding: sum((r) => (r.outstanding !== null && r.outstanding > 0 ? r.outstanding : 0)),
        notRaised: rows.filter((r) => r.status === "not_raised").length,
        overdue: rows.filter((r) => r.overdue).length,
      },
      banks: banks.map((b) => b.bank),
      months: months.map((m) => ({ month: m.month, label: monthLabel(m.month) })),
      statuses: Object.entries(TRACKER_STATUS).map(([code, label]) => ({ code, label })),
      canEdit: canEditTracker(me),
      thisMonth: today().slice(0, 7),
    };
  },

  "tracker.get": async (ctx: Ctx, a: { id: string }) => {
    const { me } = await staff(ctx);
    if (!canReadTracker(me)) throw new UserError("The Collections tracker is for Collections, Banking Alliance, Payouts and the teams that oversee them.");
    const r = await one<TrackerRow & { editor: string | null }>(ctx.env, `${TRACKER_SELECT} WHERE c.id = ?`, str(a?.id));
    if (!r) return null;
    const log = await all<{ id: string; action: string; body: string; created_at: number; name: string | null }>(
      ctx.env,
      "SELECT l.id, l.action, l.body, l.created_at, p.name FROM register_log l LEFT JOIN people p ON p.id = l.author_id WHERE l.kind = 'tracker' AND l.row_id = ? ORDER BY l.created_at DESC",
      r.id,
    );
    return {
      row: trackerView(r),
      log: log.map((l) => ({ id: l.id, action: l.action, body: l.body, at: l.created_at, by: l.name ?? "NB 360" })),
      canEdit: canEditTracker(me),
    };
  },

  "tracker.save": async (
    ctx: Ctx,
    a: {
      id?: string; bank: string; month: string; invoiceNo?: string; invoiceDate?: string; invoiceAmount?: unknown; receivedAmount?: unknown;
      receivedDate?: string; bankRef?: string; lans?: unknown; status: string; note?: string;
    },
  ) => {
    const { me } = await staff(ctx);
    if (!canEditTracker(me)) throw new UserError("Collections and Banking Alliance keep the tracker.");
    const bank = text(a?.bank, 60).replace(/\s+/g, " ");
    if (!bank) throw new UserError("Pick the bank.");
    const month = text(a?.month, 7);
    if (!isMonth(month)) throw new UserError("Pick the month the invoice covers.");
    if (month > today().slice(0, 7)) throw new UserError("The month can't be in the future.");
    const status = str(a?.status) as TrackerStatus;
    if (!(status in TRACKER_STATUS)) throw new UserError("Pick a status.");
    const r = {
      invoiceNo: text(a?.invoiceNo, 60) || null,
      invoiceDate: pastDate(a?.invoiceDate, "Invoice date"),
      invoiceAmount: money(a?.invoiceAmount, "Amount invoiced"),
      receivedAmount: money(a?.receivedAmount, "Amount received"),
      receivedDate: pastDate(a?.receivedDate, "Date received"),
      bankRef: text(a?.bankRef, 80) || null,
      lans: lansOf(a?.lans),
      note: text(a?.note, 600),
    };
    if (status !== "not_raised" && (!r.invoiceNo || !r.invoiceDate || r.invoiceAmount === null))
      throw new UserError("Once the invoice is raised, enter its number, date and amount.");
    if ((status === "part_received" || status === "received") && (r.receivedAmount === null || !r.receivedDate || !r.bankRef))
      throw new UserError("Enter the amount received, the date and the bank's reference (UTR).");
    if (status === "part_received" && !r.note) throw new UserError("Say what's still to come and why, in the note.");
    if (status === "raised" && r.receivedAmount) throw new UserError("Money has come in: mark it part received or received.");
    if (r.invoiceDate && r.invoiceDate.slice(0, 7) < month) throw new UserError("The invoice can't be dated before the month it covers.");
    if (r.receivedDate && r.invoiceDate && r.receivedDate < r.invoiceDate) throw new UserError("Money can't have come in before the invoice was raised.");
    const key = bankKey(bank);
    const env = ctx.env;
    const now = Date.now();
    const clash = await one<{ id: string; bank: string }>(env, "SELECT id, bank FROM collections_tracker WHERE bank_key = ? AND month = ?", key, month);
    let id = str(a?.id);
    if (id) {
      const old = await one<TrackerRow>(env, "SELECT * FROM collections_tracker WHERE id = ?", id);
      if (!old) throw new UserError("Tracker row not found.");
      if (clash && clash.id !== id) throw new UserError(`${clash.bank} already has a row for ${monthLabel(month)}.`);
      await run(
        env,
        "UPDATE collections_tracker SET bank = ?, bank_key = ?, month = ?, invoice_no = ?, invoice_date = ?, invoice_amount = ?, received_amount = ?, received_date = ?, bank_ref = ?, lans = ?, status = ?, note = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        bank, key, month, r.invoiceNo, r.invoiceDate, r.invoiceAmount, r.receivedAmount, r.receivedDate, r.bankRef, JSON.stringify(r.lans), status, r.note, me.id, now, id,
      );
      const what: string[] = [];
      if (old.status !== status) what.push(`${TRACKER_STATUS[old.status] ?? old.status} → ${TRACKER_STATUS[status]}`);
      if (old.invoice_amount !== r.invoiceAmount) what.push(`invoiced ${old.invoice_amount ?? "—"} → ${r.invoiceAmount ?? "—"}`);
      if (old.received_amount !== r.receivedAmount) what.push(`received ${old.received_amount ?? "—"} → ${r.receivedAmount ?? "—"}`);
      const before = parseJson<string[]>(old.lans, []).length;
      if (before !== r.lans.length) what.push(`cases ${before} → ${r.lans.length}`);
      await trackerLog(env, id, me.id, "updated", [what.join("; "), r.note !== old.note ? r.note : ""].filter(Boolean).join(". "));
    } else {
      if (clash) throw new UserError(`${clash.bank} already has a row for ${monthLabel(month)}. Open it to update it.`);
      id = newId();
      await run(
        env,
        "INSERT INTO collections_tracker (id, bank, bank_key, month, invoice_no, invoice_date, invoice_amount, received_amount, received_date, bank_ref, lans, status, note, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id, bank, key, month, r.invoiceNo, r.invoiceDate, r.invoiceAmount, r.receivedAmount, r.receivedDate, r.bankRef, JSON.stringify(r.lans), status, r.note, me.id, me.id, now, now,
      );
      await trackerLog(env, id, me.id, "added", `${TRACKER_STATUS[status]}${r.lans.length ? `, ${r.lans.length} cases` : ""}`);
    }
    return { id };
  },
};
