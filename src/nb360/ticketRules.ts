/**
 * Rules for query tickets (decided 15 Dec 2026). Plain data, used by the backend and the screens.
 *
 * Payouts sits in the middle: CRM only raises to Payouts; Payouts raises to Banking Alliance or
 * Collections (passing a CRM query on, or its own queries while processing cases); Banking Alliance
 * and Collections only raise to Payouts. CRM and Banking Alliance / Collections never meet.
 */
/** "dsa" is the outside raiser of DSA tickets (public /dsa form); no person belongs to it. */
export type TicketTeam = "crm" | "payouts" | "banking_alliance" | "collections" | "dsa";

export const TEAM_LABEL: Record<TicketTeam, string> = {
  crm: "CRM",
  payouts: "Payouts",
  banking_alliance: "Banking Alliance",
  collections: "Collections",
  dsa: "DSA",
};

/** Who each team may raise a ticket to. */
export const ROUTES: Record<TicketTeam, TicketTeam[]> = {
  crm: ["payouts"],
  payouts: ["banking_alliance", "collections"],
  banking_alliance: ["payouts"],
  collections: ["payouts"],
  dsa: ["crm"],
};

type Category = { key: string; label: string; caseType?: "mis" };
const OTHER: Category = { key: "other", label: "Other (describe the issue)" };

/** Query types by route. Every list ends with "Other", where the raiser describes the issue. */
export const CATEGORIES: Record<string, Category[]> = {
  "crm>payouts": [
    { key: "payout_doubt", label: "Payout-related doubt" },
    { key: "eligibility", label: "Is this case eligible for payout?" },
    { key: "max_cap", label: "Maximum cap for this case" },
    { key: "bank_conditions", label: "Bank conditions" },
    { key: "collections", label: "Collection-related" },
    OTHER,
  ],
  "payouts>banking_alliance": [
    { key: "eligibility", label: "Is this case eligible for payout?" },
    { key: "max_cap", label: "Maximum cap (not in the agreement)" },
    { key: "bank_conditions", label: "Bank conditions" },
    { key: "processing_doubt", label: "Bank-related doubt while processing a case" },
    OTHER,
  ],
  "payouts>collections": [
    { key: "invoice_raised", label: "Has the invoice been raised? (MIS)", caseType: "mis" },
    { key: "bank_amount", label: "Has the bank's amount been received? (MIS)", caseType: "mis" },
    { key: "spot_query", label: "Spot-case query" },
    { key: "collections", label: "Collection-related (from CRM)" },
    OTHER,
  ],
  "banking_alliance>payouts": [{ key: "more_details", label: "Need more details for a case" }, OTHER],
  "collections>payouts": [{ key: "more_details", label: "Need more details for a case" }, OTHER],
  // CRM asks a DSA (it lands with the DSA's VH in VH360, who answers or gets the DSA to).
  "crm>dsa": [
    { key: "missing_document", label: "Missing or unclear document" },
    { key: "case_details", label: "Case details needed" },
    { key: "payout_details", label: "Bank or payout details needed" },
    OTHER,
  ],
  // DSA tickets all go to CRM first, who answer or pass them on to Payouts.
  "dsa>crm": [
    { key: "payout_status", label: "Payout status" },
    { key: "payout_amount", label: "Payout amount or calculation" },
    { key: "case_status", label: "Lead or case status" },
    { key: "bank_policy", label: "Bank policy or eligibility" },
    { key: "invoice_payment", label: "Invoice or payment received" },
    OTHER,
  ],
};

/** Who may pass a ticket they're handling on to another team, as a linked ticket. */
export function passOnTargets(from: TicketTeam, to: TicketTeam): TicketTeam[] {
  if (from === "crm" && to === "payouts") return ["banking_alliance", "collections"];
  if (from === "dsa" && to === "crm") return ["payouts"];
  return [];
}

/** DSA tickets get this long for a first answer; the DSA doesn't set a deadline. */
export const DSA_DEADLINE_MS = 2 * 24 * 60 * 60 * 1000;

export function categoriesFor(from: TicketTeam, to: TicketTeam): Category[] {
  return CATEGORIES[`${from}>${to}`] ?? [];
}
export function categoryLabel(from: TicketTeam, to: TicketTeam, key: string) {
  return categoriesFor(from, to).find((c) => c.key === key)?.label ?? key;
}

/** The usual case details, offered as a checklist; any other detail can be added by name. */
/** The partner CRM's own ticket ID this query came from. Searchable, and shown in the ticket list. */
export const PARTNER_CRM_LABEL = "Partner CRM ticket ID";

export const DETAIL_CHECKLIST = ["LAN ID", "Retail ID", "Bank", "Partner or DSA", "Amount (₹)", PARTNER_CRM_LABEL];

/** Notified when a ticket is still open 3 days after its deadline. Override with TICKET_ESCALATION_EMAILS. */
export const ESCALATION_EMAILS = ["shivankur.ghosh@nobroker.in", "adityaman.patra@nobroker.in"];
export const ESCALATE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** The ticket team a person's role belongs to, if any. */
export function teamOfRole(role: string): TicketTeam | null {
  return role === "crm" || role === "payouts" || role === "banking_alliance" || role === "collections" ? role : null;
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
