/**
 * Rules for query tickets. Plain data and pure functions, used by the backend and the screens.
 *
 * Decided 15 Dec 2026, revised 26 Dec 2026 after the escalation brief:
 * - Ticket teams: CRM (with Support & Onboarding), Payouts, Banking Alliance (with Banking Ops / MIS),
 *   Collections, BFA (Invoice Ops) and Program Management (Tech / Data). City Ops raises only.
 * - Every ticket has one of 12 issue families (E01–E12); the query types are its sub-categories.
 * - Priority P0–P3 sets acknowledge and first-action targets; the deadline (resolution) is set by the raiser,
 *   no sooner than the answering team's minimum, in working days.
 * - The answering team marks a ticket Resolved with the evidence its family needs; the raiser closes it.
 * - Escalation: L1 team; L2 team admin 1 working day past the deadline; L3 Leadership admin 3 working days past;
 *   L4 marks a bank or vendor dependency.
 */

/** "dsa" is the outside raiser (or asked party) of DSA tickets; no person belongs to it. */
export type TicketTeam = "crm" | "payouts" | "banking_alliance" | "collections" | "bfa" | "program_management" | "city_ops" | "dsa";

export const TEAM_LABEL: Record<TicketTeam, string> = {
  crm: "CRM",
  payouts: "Payouts",
  banking_alliance: "Banking Alliance",
  collections: "Collections",
  bfa: "BFA",
  program_management: "Program Management",
  city_ops: "City Ops",
  dsa: "DSA",
};

/** Teams that answer tickets (City Ops only raises). */
export const ANSWERING: TicketTeam[] = ["crm", "payouts", "banking_alliance", "collections", "bfa", "program_management"];

/** Who each team may raise a ticket to. BFA and Program Management take tickets from every team. */
export const ROUTES: Record<TicketTeam, TicketTeam[]> = {
  crm: ["payouts", "banking_alliance", "bfa", "program_management"],
  payouts: ["crm", "banking_alliance", "collections", "bfa", "program_management"],
  banking_alliance: ["payouts", "bfa", "program_management"],
  collections: ["payouts", "banking_alliance", "bfa", "program_management"],
  bfa: ["crm", "payouts", "banking_alliance", "collections", "program_management"],
  program_management: ["crm", "payouts", "banking_alliance", "collections", "bfa"],
  city_ops: ["crm", "payouts", "banking_alliance", "collections", "bfa", "program_management"],
  dsa: ["crm"],
};

// ---------- Issue families ----------

export type FamilyCode = "E01" | "E02" | "E03" | "E04" | "E05" | "E06" | "E07" | "E08" | "E09" | "E10" | "E11" | "E12";
export type Family = { code: FamilyCode; label: string; owner: string; evidence: string[] };

/** The brief's 12 issue families, with what the answering team must give to mark a ticket Resolved. */
export const FAMILIES: Family[] = [
  { code: "E01", label: "Bank MIS and disbursement confirmation", owner: "Banking Alliance", evidence: ["Bank confirmation or MIS row", "Next action date"] },
  { code: "E02", label: "Invoice generation, validation, rejection", owner: "BFA; invoices to banks: Collections", evidence: ["Invoice ID", "Upload time"] },
  { code: "E03", label: "Payment failed, uncredited or initiated", owner: "Payouts; money from banks: Collections", evidence: ["UTR or retry ID", "Credit date"] },
  { code: "E04", label: "Hold and recovery", owner: "Payouts", evidence: ["Hold reason", "Amount", "Release condition", "Release confirmation"] },
  { code: "E05", label: "Bank portal, LMS, Parent/Child ID, login", owner: "CRM; outages: Banking Alliance", evidence: ["Access working, or outage restored"] },
  { code: "E06", label: "DSA onboarding, KYC, PAN, GST", owner: "CRM; API failures: Program Management", evidence: ["Profile status", "Documents and verification"] },
  { code: "E07", label: "CRM, Starship, UniView, FastPay data", owner: "Program Management", evidence: ["Affected records", "Fix checked against the source"] },
  { code: "E08", label: "DSA, VH, L1, bank, city mapping", owner: "Program Management", evidence: ["Old value", "New value", "Effective date"] },
  { code: "E09", label: "Payout %, commission, tax treatment", owner: "Payouts, with Banking Alliance", evidence: ["Rate source", "Effective date", "Product"] },
  { code: "E10", label: "Management MIS and reporting", owner: "Payouts", evidence: ["Source file", "Report version", "Reconciled total"] },
  { code: "E11", label: "Support ticket assignment and closure", owner: "CRM", evidence: ["Resolution note", "Confirmation"] },
  { code: "E12", label: "Bank, vendor and legal documentation", owner: "CRM; bank documents: Banking Alliance", evidence: ["Document type and gap", "Accepted on"] },
];
export const familyOf = (code: string | null | undefined) => FAMILIES.find((f) => f.code === code) ?? null;
export const familyName = (code: string | null | undefined) => {
  const f = familyOf(code);
  return f ? `${f.code} ${f.label}` : "";
};

// ---------- Case details ----------

export type CaseField = "lan" | "bank" | "dsaCode" | "invoiceNo" | "amount" | "caseDate";
export const CASE_FIELDS: { key: CaseField; label: string }[] = [
  { key: "lan", label: "LAN" },
  { key: "bank", label: "Bank" },
  { key: "dsaCode", label: "DSA code" },
  { key: "invoiceNo", label: "Invoice number" },
  { key: "amount", label: "Amount (₹)" },
  { key: "caseDate", label: "Original case date" },
];
export type CaseValues = Partial<Record<CaseField, string>>;

// ---------- Query types (sub-categories), by answering team ----------

export type Category = { key: string; label: string; family: FamilyCode | null; caseType?: "mis"; needs?: CaseField[]; minDays?: number };
const CASE: CaseField[] = ["lan", "bank", "dsaCode"];
/** "Other": the raiser picks the family. */
const OTHER: Category = { key: "other", label: "Other (describe the issue)", family: null };

/** What each team answers. minDays: the shortest deadline a raiser may set, in working days. */
export const TEAM_CATEGORIES: Partial<Record<TicketTeam, Category[]>> = {
  crm: [
    { key: "onboarding", label: "DSA onboarding, KYC, PAN or GST", family: "E06" },
    { key: "login_ids", label: "Bank login, LMS or Parent/Child ID for a DSA", family: "E05" },
    { key: "lead_creation", label: "Lead creation", family: "E05" },
    { key: "dsa_followup", label: "DSA follow-up or ticket closure", family: "E11" },
    { key: "dsa_documents", label: "Document needed from a DSA", family: "E12" },
    OTHER,
  ],
  payouts: [
    { key: "payment_failed", label: "Payment failed, not credited or pending", family: "E03", needs: [...CASE, "amount"], minDays: 1 },
    { key: "collections", label: "Collection-related", family: "E03", needs: ["lan", "bank"], minDays: 1 },
    { key: "hold", label: "Payout on hold or recovery", family: "E04", needs: [...CASE, "amount"], minDays: 1 },
    { key: "payout_doubt", label: "Payout-related doubt", family: "E09", minDays: 1 },
    { key: "eligibility", label: "Is this case eligible for payout?", family: "E09", minDays: 2 },
    { key: "max_cap", label: "Maximum cap for this case", family: "E09", minDays: 2 },
    { key: "bank_conditions", label: "Bank conditions", family: "E09", minDays: 2 },
    { key: "tax", label: "Commission % or tax (TDS, GST) treatment", family: "E09", minDays: 1 },
    { key: "report_mismatch", label: "Management MIS or report mismatch", family: "E10", minDays: 1 },
    { key: "more_details", label: "Need more details for a case", family: "E11", minDays: 1 },
    { ...OTHER, minDays: 1 },
  ],
  banking_alliance: [
    { key: "mis_missing", label: "Bank MIS missing or disbursement not confirmed", family: "E01", needs: CASE, minDays: 2 },
    { key: "mis_confirm", label: "Banker, CPC or RAPC confirmation needed", family: "E01", needs: CASE, minDays: 2 },
    { key: "portal_outage", label: "Bank portal or LMS down (outage)", family: "E05", minDays: 2 },
    { key: "eligibility", label: "Is this case eligible for payout?", family: "E09", minDays: 2 },
    { key: "max_cap", label: "Maximum cap (not in the agreement)", family: "E09", minDays: 2 },
    { key: "bank_conditions", label: "Bank conditions", family: "E09", minDays: 2 },
    { key: "processing_doubt", label: "Bank-related doubt while processing a case", family: "E09", minDays: 2 },
    { key: "bank_documents", label: "Bank document or agreement gap", family: "E12", minDays: 2 },
    { key: "more_details", label: "Need more details for a case", family: "E11", minDays: 2 },
    { ...OTHER, minDays: 2 },
  ],
  collections: [
    { key: "invoice_raised", label: "Has the invoice been raised to the bank? (MIS)", family: "E02", caseType: "mis", needs: ["bank"], minDays: 2 },
    { key: "bank_amount", label: "Has the bank's amount been received? (MIS)", family: "E03", caseType: "mis", needs: ["bank"], minDays: 2 },
    { key: "spot_query", label: "Spot-case query", family: "E03", needs: ["lan", "bank"], minDays: 1 },
    { key: "collections", label: "Collection-related (from CRM)", family: "E03", needs: ["lan", "bank"], minDays: 1 },
    { ...OTHER, minDays: 1 },
  ],
  bfa: [
    { key: "invoice_generate", label: "Invoice not generated", family: "E02", needs: CASE, minDays: 1 },
    { key: "invoice_validate", label: "Invoice validation or correction", family: "E02", needs: ["invoiceNo", "dsaCode", "amount"], minDays: 1 },
    { key: "invoice_rejected", label: "Invoice rejected", family: "E02", needs: ["invoiceNo", "dsaCode", "amount"], minDays: 1 },
    { key: "invoice_signature", label: "Invoice signature or upload", family: "E02", needs: ["invoiceNo", "dsaCode"], minDays: 1 },
    { ...OTHER, minDays: 1 },
  ],
  program_management: [
    { key: "data_wrong", label: "Wrong or missing data (CRM, Starship, UniView, FastPay)", family: "E07", minDays: 2 },
    { key: "system_failure", label: "System or API failure (PAN, ONGRID, Starship)", family: "E07", minDays: 2 },
    { key: "onboarding_api", label: "Onboarding or KYC check failing", family: "E06", minDays: 2 },
    { key: "mapping", label: "DSA, VH, L1, bank or city mapping wrong", family: "E08", minDays: 2 },
    { ...OTHER, minDays: 2 },
  ],
};

/** Routes that offer only some of the answering team's query types. CRM goes to Banking Alliance for outages only. */
const ROUTE_ONLY: Record<string, string[]> = { "crm>banking_alliance": ["portal_outage"] };

/** The DSA's own query types (they all go to CRM first), and CRM's questions to a DSA. */
const DSA_CATEGORIES: Record<string, Category[]> = {
  "dsa>crm": [
    { key: "payout_status", label: "Payout status", family: "E03" },
    { key: "payout_amount", label: "Payout amount or calculation", family: "E09" },
    { key: "case_status", label: "Lead or case status", family: "E01" },
    { key: "bank_policy", label: "Bank policy or eligibility", family: "E09" },
    { key: "invoice_payment", label: "Invoice or payment received", family: "E02" },
    { key: "onboarding", label: "Onboarding, KYC or documents", family: "E06" },
    { key: "login_ids", label: "Bank login or portal access", family: "E05" },
    { ...OTHER, family: "E11" },
  ],
  "crm>dsa": [
    { key: "missing_document", label: "Missing or unclear document", family: "E12" },
    { key: "case_details", label: "Case details needed", family: "E12" },
    { key: "payout_details", label: "Bank or payout details needed", family: "E03" },
    { ...OTHER, family: "E12" },
  ],
};

export function categoriesFor(from: TicketTeam, to: TicketTeam): Category[] {
  const route = `${from}>${to}`;
  if (DSA_CATEGORIES[route]) return DSA_CATEGORIES[route];
  if (!ROUTES[from]?.includes(to)) return [];
  const list = TEAM_CATEGORIES[to] ?? [];
  const only = ROUTE_ONLY[route];
  return only ? list.filter((c) => only.includes(c.key)) : list;
}
/** The query type as stored, looked up even on routes that no longer offer it. */
export function categoryOf(from: TicketTeam, to: TicketTeam, key: string): Category | null {
  return DSA_CATEGORIES[`${from}>${to}`]?.find((c) => c.key === key) ?? TEAM_CATEGORIES[to]?.find((c) => c.key === key) ?? null;
}
export function categoryLabel(from: TicketTeam, to: TicketTeam, key: string) {
  return categoryOf(from, to, key)?.label ?? key;
}

/** A handler passes a ticket on to any team its own team raises to, as a linked ticket (never back to the raiser). */
export function passOnTargets(from: TicketTeam, to: TicketTeam): TicketTeam[] {
  return (ROUTES[to] ?? []).filter((t) => t !== from && t !== "dsa");
}

// ---------- Priority ----------

export type Priority = "P0" | "P1" | "P2" | "P3";
type Target = { hours?: number; workHours?: number; workDays?: number };
/** Starting targets chosen on 26 Dec 2026 (acknowledge / first action). Super admins will edit them in settings. */
export const PRIORITIES: { key: Priority; label: string; ack: Target; first: Target; text: string }[] = [
  { key: "P0", label: "P0 Critical", ack: { hours: 1 }, first: { hours: 4 }, text: "Acknowledge in 1 hour, first action in 4 hours. Alerts the team admin and Leadership at once." },
  { key: "P1", label: "P1 High", ack: { workHours: 4 }, first: { workDays: 1 }, text: "Acknowledge in 4 working hours, first action in 1 working day." },
  { key: "P2", label: "P2 Normal", ack: { workDays: 1 }, first: { workDays: 2 }, text: "Acknowledge in 1 working day, first action in 2 working days." },
  { key: "P3", label: "P3 Low", ack: { workDays: 2 }, first: { workDays: 5 }, text: "Acknowledge in 2 working days, first action in 5 working days." },
];
export const isPriority = (p: unknown): p is Priority => PRIORITIES.some((x) => x.key === p);

// ---------- Working time (India): Monday to Saturday, 10:00–19:00, less holidays ----------

const IST = 5.5 * 3_600_000;
const DAY = 86_400_000;
export const OPEN_MIN = 10 * 60;
export const CLOSE_MIN = 19 * 60;
const local = (ms: number) => ms + IST;
const dayStart = (ms: number) => Math.floor(local(ms) / DAY) * DAY - IST; // that India day's 00:00, as UTC ms
const minuteOf = (ms: number) => Math.floor((local(ms) % DAY) / 60_000);
const isoOf = (ms: number) => new Date(local(ms)).toISOString().slice(0, 10);
const isWorkingDay = (ms: number, holidays: string[]) => new Date(local(ms)).getUTCDay() !== 0 && !holidays.includes(isoOf(ms));
const nextWorkingDay = (start: number, holidays: string[]) => {
  let d = start + DAY;
  while (!isWorkingDay(d, holidays)) d += DAY;
  return d;
};

/** The first working moment at or after ms. */
export function nextOpen(ms: number, holidays: string[]): number {
  const d = dayStart(ms);
  if (isWorkingDay(d, holidays)) {
    const m = minuteOf(ms);
    if (m < OPEN_MIN) return d + OPEN_MIN * 60_000;
    if (m < CLOSE_MIN) return ms;
  }
  return nextWorkingDay(d, holidays) + OPEN_MIN * 60_000;
}
export function addWorkingHours(ms: number, hours: number, holidays: string[]): number {
  let t = nextOpen(ms, holidays);
  let left = hours * 60;
  for (;;) {
    const room = CLOSE_MIN - minuteOf(t);
    if (left <= room) return t + left * 60_000;
    left -= room;
    t = nextWorkingDay(dayStart(t), holidays) + OPEN_MIN * 60_000;
  }
}
/** The same time of day, n working days later (counting from the next working moment). */
export function addWorkingDays(ms: number, days: number, holidays: string[]): number {
  const t = nextOpen(ms, holidays);
  let d = dayStart(t);
  for (let i = 0; i < days; i++) d = nextWorkingDay(d, holidays);
  return d + (t - dayStart(t));
}
export function targetAt(start: number, t: Target, holidays: string[]) {
  if (t.hours) return start + t.hours * 3_600_000;
  if (t.workHours) return addWorkingHours(start, t.workHours, holidays);
  return addWorkingDays(start, t.workDays ?? 1, holidays);
}
export function priorityDue(start: number, p: Priority, holidays: string[]) {
  const spec = PRIORITIES.find((x) => x.key === p)!;
  return { ack: targetAt(start, spec.ack, holidays), first: targetAt(start, spec.first, holidays) };
}
/** The earliest deadline a raiser may set for this query type. */
export function minDeadline(now: number, to: TicketTeam, category: string, holidays: string[]) {
  const days = TEAM_CATEGORIES[to]?.find((c) => c.key === category)?.minDays ?? 0;
  return days ? addWorkingDays(now, days, holidays) : now;
}
/** DSA queries: payout and case status by 7 pm the same working day (if raised by 2 pm), others 2 working days. */
export function dsaDeadline(now: number, category: string, holidays: string[]) {
  if (category === "payout_status" || category === "case_status") {
    const d = dayStart(now);
    const today = isWorkingDay(d, holidays) && minuteOf(now) < 14 * 60;
    return (today ? d : nextWorkingDay(d, holidays)) + CLOSE_MIN * 60_000;
  }
  return addWorkingDays(now, 2, holidays);
}

// ---------- Escalation ----------

export const L2_AFTER_DAYS = 1;
export const L3_AFTER_DAYS = 3;
/** Reopen within 7 days of closing. */
export const REOPEN_DAYS = 7;

// ---------- Other ----------

/** The partner CRM's own ticket ID this query came from. Searchable, and shown in the ticket list. */
export const PARTNER_CRM_LABEL = "Partner CRM ticket ID";
/** Extra details offered as a checklist (LAN, bank, DSA code, invoice and amount have their own fields). */
export const DETAIL_CHECKLIST = ["Retail ID", PARTNER_CRM_LABEL];

/** The ticket team a person's role belongs to, if any. */
export function teamOfRole(role: string): TicketTeam | null {
  return (ANSWERING as string[]).includes(role) || role === "city_ops" ? (role as TicketTeam) : null;
}

/** Teams a person can act for: their own; Banking Alliance also covers its Collections sub-function. */
export function teamsOfRole(role: string): TicketTeam[] {
  const t = teamOfRole(role);
  if (!t) return [];
  return t === "banking_alliance" ? ["banking_alliance", "collections"] : [t];
}

/** NB Loans ticket: NBLT and a 6-digit sequence, e.g. NBLT000042. */
export const ticketNo = (n: number) => `NBLT${String(n).padStart(6, "0")}`;
/** DSA tickets are stored with negative numbers (their own sequence): -1 is DSAT000001. */
export const ticketName = (t: { number: number }) => (t.number < 0 ? `DSAT${String(-t.number).padStart(6, "0")}` : ticketNo(t.number));

/** A YYYY-MM-DD date as the end of that day, India time. */
export const endOfDayIst = (d: string) => Date.parse(`${d}T23:59:59+05:30`);

/** A YYYY-MM-DD date and HH:MM time, India time. */
export const atIst = (d: string, t: string) => Date.parse(`${d}T${t}:00+05:30`);
