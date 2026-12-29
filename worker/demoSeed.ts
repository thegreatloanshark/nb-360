/**
 * Made-up data for the demo site (nb360-demo): SQL that wipes the demo database's people, VHs and tickets and fills
 * them again, with times relative to now so the demo always looks current. The demo Worker runs it when its
 * database is empty and on "Reset demo data"; nothing else may call it.
 */
export function demoSeed(now: number): string[] {
const H = 3_600_000, D = 24 * H;
const q = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const out: string[] = [];
const ins = (table: string, row: Record<string, unknown>) => out.push(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(q).join(", ")});`);

out.push("DELETE FROM branding_flags;", "DELETE FROM branding_library;", "DELETE FROM catalog_bank_state;", "DELETE FROM branding_events;", "DELETE FROM branding_codes;", "DELETE FROM branding_outbox;", "DELETE FROM branding_requests;", "DELETE FROM finance_emails;", "DELETE FROM payout_rows;", "DELETE FROM notifications;", "DELETE FROM attachments;", "DELETE FROM ticket_messages;", "DELETE FROM register_log;", "DELETE FROM bank_page_versions;", "DELETE FROM bank_pages;", "DELETE FROM catalog_products;", "DELETE FROM collections_tracker;", "DELETE FROM holds;", "DELETE FROM missing_mis;", "UPDATE tickets SET parent_id = NULL;", "DELETE FROM tickets;", "DELETE FROM incidents;", "DELETE FROM vhs;", "DELETE FROM people WHERE id <> 'p_dsa';");

// Location (Team table, column D). Farhan (City Ops) covers Pune and Mumbai, so he sees only those tickets.
const DEMO_PLACES: Record<string, string[]> = {
  p_arjun: ["Bengaluru"], p_sneha: ["Pune"], p_imran: ["Mumbai"], p_deepak: ["Bengaluru"], p_pooja: ["Bengaluru"],
  p_vivek: ["Bengaluru"], p_ritu: ["Chennai"], p_farhan: ["Pune", "Mumbai"], p_neha: ["Bengaluru"], p_sanjay: ["Hyderabad"],
};
const people = [
  ["p_kavya", "Kavya Menon", "kavya.menon", "leadership", 1, []],
  ["p_anita", "Anita Desai", "anita.desai", "leadership", 0, ["crm", "payouts"]],
  ["p_arjun", "Arjun Rao", "arjun.rao", "crm", 0, ["crm"]],
  ["p_sneha", "Sneha Kulkarni", "sneha.kulkarni", "crm", 0, []],
  ["p_imran", "Imran Shaikh", "imran.shaikh", "crm", 0, []],
  ["p_deepak", "Deepak Nair", "deepak.nair", "payouts", 0, ["payouts"]],
  ["p_pooja", "Pooja Bhat", "pooja.bhat", "payouts", 0, []],
  ["p_vivek", "Vivek Iyer", "vivek.iyer", "banking_alliance", 0, ["banking_alliance", "collections"]],
  ["p_ritu", "Ritu Agarwal", "ritu.agarwal", "collections", 0, []],
  ["p_farhan", "Farhan Qureshi", "farhan.qureshi", "city_ops", 0, []],
  ["p_neha", "Neha Joshi", "neha.joshi", "program_management", 0, []],
  ["p_sanjay", "Sanjay Patil", "sanjay.patil", "bfa", 0, []],
  ["p_rohan", "Rohan Kapoor", "rohan.kapoor", "branding", 0, []],
];
for (const [id, name, user, role, sa, adminOf] of people as [string, string, string, string, number, string[]][])
  ins("people", {
    id, name, email: `${user}@demo.nb360`, role, active: 1, super_admin: sa, audit_viewer: sa, created_at: now - 40 * D, admin_of: JSON.stringify(adminOf),
    joined_at: now - 30 * D, directory_synced_at: now, locations: JSON.stringify(DEMO_PLACES[id] ?? []),
  });

const vhs = [
  ["DSA00900001", "Meera Pillai", "meera.pillai", "9800000001", "meerademo"],
  ["DSA00900002", "Karan Malhotra", "karan.malhotra", "9800000002", "karandemo"],
  ["DSA00900003", "Lakshmi Reddy", "lakshmi.reddy", "9800000003", "lakshmidemo"],
];
for (const [code, name, user, mobile, slug] of vhs) ins("vhs", { dsa_code: code, name, email: `${user}@demo.nb360`, mobile, role: "vh", active: 1, slug, synced_at: now });

const dsas = {
  suresh: { dsa_name: "Suresh Yadav", dsa_code: "NBST400101", dsa_mobile: "9811100101", dsa_email: "suresh.yadav@example.com", dsa_city: "Pune", vh_code: "DSA00900001" },
  anjali: { dsa_name: "Anjali Gupta", dsa_code: "NBST400102", dsa_mobile: "9811100102", dsa_email: "anjali.gupta@example.com", dsa_city: "Mumbai", vh_code: "DSA00900001" },
  manoj: { dsa_name: "Manoj Tiwari", dsa_code: "NBST400205", dsa_mobile: "9811100205", dsa_email: "manoj.tiwari@example.com", dsa_city: "Lucknow", vh_code: "DSA00900002" },
  divya: { dsa_name: "Divya Krishnan", dsa_code: "NBST400311", dsa_mobile: "9811100311", dsa_email: "divya.k@example.com", dsa_city: "Chennai", vh_code: "DSA00900003" },
  prakash: { dsa_name: "Prakash Jain", dsa_code: "NBST400312", dsa_mobile: "9811100312", dsa_email: "prakash.jain@example.com", dsa_city: "Hyderabad", vh_code: "DSA00900003" },
};

let m = 0;
const msg = (ticket_id: string, author_id: string, side: string, kind: string, body: string, at: number, outside_author: string | null = null) =>
  ins("ticket_messages", { id: `m_${++m}`, ticket_id, author_id, side, kind, body, created_at: at, outside_author });

function ticket(t: Record<string, any>) {
  const base = { other_text: null, case_type: null, details: "[]", status: "open", waiting_on: "handler", parent_id: null, assignee_id: null, closed_at: null, rating_tat: null, rating_quality: null, rating_comment: null, escalated_at: null, escalated_by: null, escalation_reason: null, ref: null, raised_via: null };
  const row: Record<string, any> = { ...base, priority: "P2", esc_level: 1, ...t, details: JSON.stringify(t.details ?? []) };
  row.last_activity_at ??= row.created_at;
  // Acknowledge and first-action targets (roughly P2's), met once someone on the team has acted.
  row.ack_due ??= row.created_at + (row.priority === "P0" ? H : row.priority === "P1" ? 4 * H : D);
  row.first_action_due ??= row.created_at + (row.priority === "P0" ? 4 * H : row.priority === "P1" ? D : 2 * D);
  if (row.assignee_id) {
    row.acknowledged_at ??= row.created_at + 2 * H;
    row.first_action_at ??= row.last_activity_at;
  }
  ins("tickets", row);
}

// ---------- Internal tickets (NBLT) ----------
ticket({ id: "t101", number: 101, raised_by: "p_sneha", from_team: "crm", to_team: "payouts", category: "payout_doubt", subject: "Payout not reflecting for HDFC home loan",
  description: "Partner says the January payout for this case is missing on FastPay. Disbursed on 12 Jan.", details: [{ label: "Partner or DSA", value: "Suresh Yadav" }],
  deadline: now + 1 * D, waiting_on: "raiser", assignee_id: "p_pooja", created_at: now - 2 * D, last_activity_at: now - 5 * H,
  priority: "P1", family: "E09", case_lan: "HD55102", case_bank: "HDFC", dsa_code: "NBST400101", case_amount: 18400 });
msg("t101", "p_pooja", "handler", "message", "The case is in the February cycle, not January: disbursal was after the MIS cut-off. Can you confirm the partner's FastPay ID?", now - 5 * H);

ticket({ id: "t102", number: 102, raised_by: "p_imran", from_team: "crm", to_team: "payouts", category: "max_cap", subject: "Maximum cap for ICICI balance transfer",
  description: "DSA asks what the payout cap is for a ₹2.4 Cr BT case.", 
  deadline: now - 1 * D, created_at: now - 3 * D, family: "E09", case_bank: "ICICI", case_amount: 24000000 });

ticket({ id: "t103", number: 103, raised_by: "p_deepak", from_team: "payouts", to_team: "banking_alliance", category: "bank_conditions", subject: "Axis Bank conditions for LAP above ₹1 Cr",
  description: "Do the new Axis conditions apply to cases logged before 1 Dec?", details: [{ label: "Bank", value: "Axis" }],
  deadline: now + 2 * D, assignee_id: "p_vivek", created_at: now - 1 * D, last_activity_at: now - 20 * H });
msg("t103", "p_vivek", "handler", "assigned", "Vivek Iyer picked this up.", now - 20 * H);

ticket({ id: "t104", number: 104, raised_by: "p_pooja", from_team: "payouts", to_team: "collections", category: "bank_amount", case_type: "mis", subject: "SBI November MIS: payment not received",
  description: "Invoice raised on 5 Dec for 14 cases; nothing received yet.", 
  deadline: now - 4 * D, created_at: now - 9 * D, last_activity_at: now - 1 * D, escalated_at: now - 1 * D, escalation_reason: "Still open 3 working days after the deadline.",
  family: "E03", case_bank: "SBI", case_amount: 312000, assignee_id: "p_ritu", esc_level: 3, l2_at: now - 3 * D, l3_at: now - 1 * D, external_wait: "SBI alliance team", external_wait_at: now - 3 * D });
msg("t104", "p_ritu", "handler", "message", "Following up with SBI's alliance team; they promised an update this week.", now - 3 * D);
msg("t104", "p_ritu", "handler", "external", "L4: waiting on SBI alliance team.", now - 3 * D);
msg("t104", "p_dsa", "handler", "escalated", "Escalated to L2 (Collections admin): past its deadline by 1 day.", now - 3 * D);
msg("t104", "p_dsa", "handler", "escalated", "Escalated to L3 (Leadership): past its deadline by 3 days.", now - 1 * D);

ticket({ id: "t105", number: 105, raised_by: "p_arjun", from_team: "crm", to_team: "payouts", category: "eligibility", subject: "Is the Kotak top-up case eligible?",
  description: "Top-up on an existing Kotak loan, logged by a new DSA.", details: [{ label: "Bank", value: "Kotak" }, { label: "LAN ID", value: "KT20931" }],
  deadline: now - 5 * D, status: "closed", assignee_id: "p_deepak", created_at: now - 8 * D, closed_at: now - 6 * D, last_activity_at: now - 6 * D, rating_tat: 5, rating_quality: 4, rating_comment: "Quick and clear." });
msg("t105", "p_deepak", "handler", "message", "Yes, eligible: top-ups count as new business for Kotak this quarter.", now - 7 * D);
msg("t105", "p_arjun", "raiser", "closed", "Closed. TAT 5/5, quality of resolution 4/5. \"Quick and clear.\"", now - 6 * D);

ticket({ id: "t106", number: 106, raised_by: "p_ritu", from_team: "collections", to_team: "payouts", category: "more_details", subject: "LAN list for Kotak spot cases",
  description: "Need the LAN IDs for the 6 spot cases in the December invoice.", deadline: now - 10 * D, status: "closed", assignee_id: "p_pooja",
  created_at: now - 12 * D, closed_at: now - 10 * D, last_activity_at: now - 10 * D, rating_tat: 3, rating_quality: 4 });
msg("t106", "p_pooja", "handler", "message", "Shared on the sheet: KT20101 to KT20106.", now - 11 * D);
msg("t106", "p_ritu", "raiser", "closed", "Closed. TAT 3/5, quality of resolution 4/5.", now - 10 * D);

ticket({ id: "t108", number: 108, raised_by: "p_pooja", from_team: "payouts", to_team: "bfa", category: "invoice_rejected", subject: "DSA invoice rejected: GST number mismatch",
  description: "Invoice for Suresh Yadav's December cases was rejected by the bank's portal: GSTIN on the invoice doesn't match the profile.",
  deadline: now + 1 * D, status: "resolved", waiting_on: "raiser", assignee_id: "p_sanjay", created_at: now - 2 * D, last_activity_at: now - 3 * H,
  family: "E02", case_invoice_no: "INV-NB-24117", dsa_code: "NBST400101", case_amount: 46200, resolved_at: now - 3 * H, resolved_by: "p_sanjay",
  resolution: JSON.stringify({ evidence: [{ label: "Invoice ID", value: "INV-NB-24117-R1" }, { label: "Upload time", value: "Today, 11:40 am" }], note: "Regenerated with the GSTIN on the FastPay profile." }) });
msg("t108", "p_sanjay", "handler", "resolved", "Marked resolved. Invoice ID: INV-NB-24117-R1; Upload time: Today, 11:40 am. Regenerated with the GSTIN on the FastPay profile.", now - 3 * H);

ticket({ id: "t109", number: 109, raised_by: "p_farhan", from_team: "city_ops", to_team: "program_management", category: "mapping", subject: "Pune DSAs mapped to the wrong VH",
  description: "Six Pune DSAs show Karan Malhotra as their VH in Starship; they belong to Meera Pillai.", deadline: now + 2 * D, priority: "P1",
  assignee_id: "p_neha", created_at: now - 6 * H, last_activity_at: now - 2 * H, family: "E08" });
msg("t109", "p_neha", "handler", "message", "Found them: the import on 2 Dec used the old city list. Fixing in Starship today.", now - 2 * H);

ticket({ id: "t110", number: 110, raised_by: "p_imran", from_team: "crm", to_team: "payouts", category: "hold", subject: "Payout on hold for two weeks, no reason given",
  description: "DSA's payout of ₹52,000 has been on hold since the 12th. Nobody has told him why.", deadline: now + 1 * D, priority: "P0", created_at: now - 90 * 60_000,
  family: "E04", case_lan: "AX88012", case_bank: "Axis", dsa_code: "NBST400205", case_amount: 52000 });
ticket({ id: "t111", number: 111, raised_by: "p_sneha", from_team: "crm", to_team: "payouts", category: "hold", subject: "Manoj Tiwari payout held",
  description: "Same DSA called again about the held payout.", deadline: now + 1 * D, created_at: now - 40 * 60_000, duplicate_of: "t110",
  family: "E04", case_lan: "AX88012", case_bank: "Axis", dsa_code: "NBST400205", case_amount: 52000 });
msg("t111", "p_sneha", "raiser", "linked", "Raised although an open ticket matches the same case; linked to it.", now - 40 * 60_000);

// ---------- DSA tickets (DSAT): VH360 ----------
const dsat = (n: number, suffix: string) => `DSAT${String(n).padStart(6, "0")}-${suffix}`;
ticket({ id: "d1", number: -1, family: "E03", ref: dsat(1, "PQ4K7M"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "link", category: "payout_status", subject: "February payout not received",
  description: "Two of my cases were disbursed in February but the payout is not on FastPay yet.", details: [{ label: "Customer name", value: "R. Deshmukh" }, { label: "Bank", value: "HDFC" }],
  deadline: now + 1 * D, created_at: now - 3 * H, ...dsas.suresh });

ticket({ id: "d2", number: -2, ref: dsat(2, "HT8WNA"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "link", category: "payout_amount", subject: "Payout lower than expected",
  description: "I got ₹9,800 for an ICICI case; the grid says 0.6% of ₹22 lakh.", details: [{ label: "Loan account / LAN", value: "IC66120" }, { label: "Bank", value: "ICICI" }],
  deadline: now + 1 * D, assignee_id: "p_arjun", created_at: now - 1 * D, last_activity_at: now - 6 * H, ...dsas.anjali });
msg("d2", "p_arjun", "handler", "message", "Thanks Anjali. We're checking the calculation with our Payouts team and will update you here.", now - 20 * H);
msg("d2", "p_arjun", "handler", "passed_on", "Passed on to Payouts.", now - 20 * H);
ticket({ id: "t107", number: 107, parent_id: "d2", raised_by: "p_arjun", from_team: "crm", to_team: "payouts", category: "payout_doubt", subject: "Payout lower than expected (DSAT000002)",
  description: "DSA got ₹9,800; expects 0.6% of ₹22 lakh = ₹13,200.", details: [{ label: "LAN ID", value: "IC66120" }, { label: "Bank", value: "ICICI" }, { label: "Partner or DSA", value: "Anjali Gupta" }],
  deadline: now + 12 * H, assignee_id: "p_deepak", created_at: now - 20 * H, last_activity_at: now - 6 * H });
msg("t107", "p_deepak", "handler", "message", "The case had a subvention cut: 0.45% applies. Sharing the working shortly.", now - 6 * H);

ticket({ id: "d3", number: -3, ref: dsat(3, "ZB3RXE"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "vh", category: "case_status", subject: "Status of Mr. Verma's home loan file",
  description: "Logged with Bank of Baroda three weeks ago; customer is asking for an update.", details: [{ label: "Customer name", value: "A. Verma" }, { label: "Bank", value: "Bank of Baroda" }],
  deadline: now + 1 * D, waiting_on: "raiser", assignee_id: "p_sneha", created_at: now - 2 * D, last_activity_at: now - 4 * H, ...dsas.manoj });
msg("d3", "p_sneha", "handler", "message", "Could you share the application number from the bank's login receipt? We can't find the file by name.", now - 4 * H);

ticket({ id: "d4", number: -4, ref: dsat(4, "MC9TQY"), raised_by: "p_sneha", from_team: "crm", to_team: "dsa", raised_via: "crm", category: "missing_document", subject: "Sanction letter needed for LAN IC77810",
  description: "Payouts needs the sanction letter to release this payout. Please upload a copy.", deadline: now + 2 * D, created_at: now - 1 * D, ...dsas.divya });

ticket({ id: "d5", number: -5, ref: dsat(5, "KR6PLD"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "link", category: "bank_policy", subject: "Is a self-employed LAP case eligible with Axis?",
  description: "Customer has 2 years of ITR.", deadline: now - 4 * D, status: "closed", assignee_id: "p_imran", created_at: now - 6 * D, closed_at: now - 4 * D, last_activity_at: now - 4 * D,
  rating_tat: 4, rating_quality: 5, ...dsas.prakash });
msg("d5", "p_imran", "handler", "message", "Axis needs 3 years of ITR for self-employed LAP. With 2 years, try HDFC or ICICI.", now - 5 * D);
msg("d5", "p_dsa", "raiser", "closed", "Closed by Prakash Jain (DSA). TAT 4/5, quality of resolution 5/5.", now - 4 * D, "dsa");

ticket({ id: "d6", number: -6, ref: dsat(6, "WE2GHU"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "link", category: "invoice_payment", subject: "Invoice for November cases",
  description: "Do I need to raise an invoice for my November cases?", deadline: now - 8 * D, status: "closed", assignee_id: "p_arjun", created_at: now - 10 * D, closed_at: now - 8 * D, last_activity_at: now - 8 * D,
  rating_tat: 5, rating_quality: 5, rating_comment: "Very helpful", ...dsas.suresh });
msg("d6", "p_arjun", "handler", "message", "No invoice needed from you: payouts go out on FastPay in the third week of the month.", now - 9 * D);
msg("d6", "p_dsa", "raiser", "closed", "Closed by Meera Pillai (VH). TAT 5/5, quality of resolution 5/5. \"Very helpful\"", now - 8 * D, "vh:DSA00900001");

ticket({ id: "d7", number: -7, ref: dsat(7, "YN5JSF"), raised_by: "p_dsa", from_team: "dsa", to_team: "crm", raised_via: "link", category: "case_status", subject: "File stuck at login for 10 days",
  description: "SBI file logged on the 2nd, no movement since.", details: [{ label: "Bank", value: "SBI" }], deadline: now - 1 * D, assignee_id: "p_imran", created_at: now - 3 * D, last_activity_at: now - 2 * D, ...dsas.divya });
msg("d7", "p_imran", "handler", "assigned", "Imran Shaikh picked this up.", now - 2 * D);

// ---------- Notifications ----------
let n = 0;
const note = (person_id: string, kind: string, title: string, link: string, at: number, read = false) => ins("notifications", { id: `n_${++n}`, person_id, kind, title, link, created_at: at, read_at: read ? at + H : null });
for (const p of ["p_arjun", "p_sneha", "p_imran"]) note(p, "ticket.new", "DSAT000001 from Suresh Yadav (DSA, Meera Pillai's): February payout not received", "#tickets:d1", now - 3 * H);
note("p_sneha", "ticket.reply", "NBLT000101: Payouts replied", "#tickets:t101", now - 5 * H);
note("p_deepak", "ticket.new", "NBLT000107 from CRM: Payout lower than expected (DSAT000002)", "#tickets:t107", now - 20 * H, true);
note("p_kavya", "ticket.escalated", "NBLT000104 escalated to L3 (Leadership) (Payouts → Collections): 3 days past its deadline", "#tickets:t104", now - 1 * D);
note("p_deepak", "ticket.p0", "P0 NBLT000110 to Payouts from Imran Shaikh: Payout on hold for two weeks, no reason given", "#tickets:t110", now - 90 * 60_000);
note("p_anita", "ticket.p0", "P0 NBLT000110 to Payouts from Imran Shaikh: Payout on hold for two weeks, no reason given", "#tickets:t110", now - 90 * 60_000);
note("p_pooja", "ticket.resolved", "NBLT000108 marked resolved by BFA: confirm and close it, or say it isn't fixed", "#tickets:t108", now - 3 * H);
note("p_vivek", "ticket.overdue", "NBLT000104 is past its deadline", "#tickets:t104", now - 4 * D);

// Phase 2b: CRM routes by VH, Payouts by bank; Imran is away; saved replies for CRM and Payouts.
out.push("DELETE FROM routing;", "DELETE FROM reply_templates;", "DELETE FROM audit_log;");
ins("routing", { team: "crm", mode: "vh", rules: JSON.stringify({ DSA00900001: "p_sneha", DSA00900002: "p_imran", DSA00900003: "p_arjun" }), updated_at: now - 5 * D, updated_by: "p_arjun" });
ins("routing", { team: "payouts", mode: "bank", rules: JSON.stringify({ "hdfc bank": "p_pooja", "axis bank": "p_pooja", "icici bank": "p_deepak" }), updated_at: now - 6 * D, updated_by: "p_deepak" });
out.push(`UPDATE people SET away = 1, away_note = 'On leave till Monday', away_since = ${now - 1 * D} WHERE id = 'p_imran';`);
ins("reply_templates", { id: "rt1", team: "crm", title: "Passed to Payouts", body: "Thanks for writing in. We've asked our Payouts team to check this case and will update you here as soon as we hear back.", updated_at: now - 4 * D, updated_by: "p_arjun" });
ins("reply_templates", { id: "rt2", team: "crm", title: "Need the LAN", body: "Could you share the loan account number (LAN) and the bank for this case? We'll check it as soon as we have them.", updated_at: now - 4 * D, updated_by: "p_arjun" });
ins("reply_templates", { id: "rt3", team: "payouts", title: "Payout under process", body: "This payout is being processed. We'll share the UTR and credit date here once the bank confirms.", updated_at: now - 6 * D, updated_by: "p_deepak" });
// The Audit log (its one reader in the demo is Kavya): a few administrative actions.
let al = 0;
const auditRow = (at: number, actor_id: string | null, actor_label: string, action: string, target: string, old_value: string | null, new_value: string | null, note: string | null, ticket_id: string | null = null) =>
  ins("audit_log", { id: `al_${++al}`, at, actor_id, actor_label, action, ticket_id, target, old_value, new_value, note });
auditRow(now - 6 * D, "p_deepak", "Deepak Nair", "routing.change", "Payouts routing", "By hand", "By bank", "HDFC and Axis to Pooja");
auditRow(now - 4 * D, null, "NB 360 (automatic)", "ticket.escalate", "NBLT000104", "L1", "L2", "Past its deadline", "t104");
auditRow(now - 3 * D, "p_anita", "Anita Desai", "ticket.deadline", "NBLT000101", "27 Dec 2026", "29 Dec 2026", "Bank asked for two more days", "t101");
auditRow(now - 2 * D, null, "NB 360 (automatic)", "ticket.escalate", "NBLT000104", "L2", "L3", "3 working days past its deadline", "t104");
auditRow(now - 1 * D, "p_arjun", "Arjun Rao", "ticket.assign", "DSAT000003", "Imran Shaikh", "Arjun Rao", null);
// Phase 3: where each case is (as setLocation does), and a staff note from City Ops.
out.push(`UPDATE tickets SET location = COALESCE(NULLIF(TRIM(dsa_city), ''), (SELECT group_concat(j.value, ', ') FROM people r, json_each(r.locations) j WHERE r.id = tickets.raised_by));`);
out.push(`UPDATE tickets SET location = (SELECT p.location FROM tickets p WHERE p.id = tickets.parent_id) WHERE parent_id IS NOT NULL;`);
msg("t110", "p_farhan", "handler", "note", "Two more DSAs in Mumbai have the same hold. Worth checking whether it's one bank-side issue.", now - 60 * 60_000);
note("p_deepak", "ticket.note", "NBLT000110: staff note from Farhan Qureshi", "#tickets:t110", now - 60 * 60_000);
note("p_arjun", "ticket.queue", "In your queue (Imran Shaikh is away): DSAT000003 from Manoj Tiwari (DSA, Karan Malhotra's)", "#tickets", now - 2 * H);

// Phase 4a: an open bank-portal incident (one DSA query linked to it), a restored outage, and the two registers.
const day = (daysAgo: number) => new Date(now - daysAgo * D + 5.5 * H).toISOString().slice(0, 10);
const plog = (kind: string, row_id: string, author_id: string, action: string, body: string, at: number) =>
  ins("register_log", { id: `rl_${++m}`, kind, row_id, author_id, action, body, created_at: at });
ins("incidents", { id: "i1", number: 1, title: "File status not updating for partner logins", affects: "SBI partner portal", kind: "bank", description: "Files logged since the 2nd show no movement on the partner portal; SBI's branch sees them moving. Started after SBI's portal upgrade.", status: "workaround", owner_team: "banking_alliance", started_at: now - 3 * D, workaround: "Ask Banking Alliance for the file's status from SBI's branch tracker; share the application number.", workaround_at: now - 2 * D, show_vh: 1, opened_by: "p_vivek", created_at: now - 2 * D - 4 * H, updated_at: now - 2 * D });
ins("incidents", { id: "i2", number: 2, title: "PAN verification failing at onboarding", affects: "PAN verification (ONGRID)", kind: "vendor", description: "New DSA onboarding blocked: PAN checks time out.", status: "restored", owner_team: "program_management", started_at: now - 6 * D, restored_at: now - 2 * D, show_vh: 1, opened_by: "p_neha", created_at: now - 5 * D, updated_at: now - 2 * D });
out.push(`UPDATE tickets SET incident_id = 'i1' WHERE id = 'd7';`);
msg("d7", "p_vivek", "handler", "note", "Linked to incident INC000001: SBI partner portal: File status not updating for partner logins.", now - 2 * D);
plog("incident", "i1", "p_vivek", "opened", "", now - 2 * D - 4 * H);
plog("incident", "i1", "p_vivek", "workaround", "Ask Banking Alliance for the file's status from SBI's branch tracker; share the application number.", now - 2 * D);
plog("incident", "i1", "p_imran", "linked", "DSAT000007: File stuck at login for 10 days", now - 2 * D);
plog("incident", "i1", "p_vivek", "note", "SBI's IT team has a fix in testing; expected Monday.", now - 5 * H);
plog("incident", "i2", "p_neha", "opened", "", now - 5 * D);
plog("incident", "i2", "p_neha", "restored", "ONGRID fixed the timeout; three test PANs verified.", now - 2 * D);

ins("holds", { id: "h1", number: 1, lan: "AX88012", bank: "Axis", dsa_code: "NBST400205", dsa_name: "Manoj Tiwari", amount: 52000, reason: "missing_mis", reason_note: "Axis hasn't confirmed the case in its November MIS", evidence: "Axis November MIS (sheet of 2 Dec) has no line for AX88012.", held_since: day(16), owner_id: "p_pooja", next_action: "Chase Axis CPC for the MIS line", next_action_due: day(1), status: "on_hold", ticket_id: "t110", created_by: "p_pooja", created_at: now - 50 * 60_000, updated_at: now - 50 * 60_000 });
ins("holds", { id: "h2", number: 2, lan: "KT20931", bank: "Kotak", dsa_code: "NBST400311", dsa_name: "Divya Krishnan", amount: 12000, reason: "recovery", reason_note: "Earlier case foreclosed in 4 months: clawback due", evidence: "Kotak foreclosure letter, 18 Nov; recovery worked out at ₹12,000.", held_since: day(41), owner_id: "p_deepak", next_action: "Adityaman to approve setting the recovery off against this payout", next_action_due: day(-2), status: "release_requested", created_by: "p_deepak", created_at: now - 41 * D, updated_at: now - 1 * D });
ins("holds", { id: "h3", number: 3, lan: "IC66120", bank: "ICICI", dsa_code: "NBST400102", dsa_name: "Anjali Gupta", amount: 9800, reason: "documents", reason_note: "Sanction letter not on file", evidence: "", held_since: day(9), owner_id: null, next_action: "", status: "on_hold", created_by: "p_sanjay", created_at: now - 9 * D, updated_at: now - 9 * D });
ins("holds", { id: "h4", number: 4, lan: "SB77120", bank: "SBI", dsa_code: "NBST400101", dsa_name: "Suresh Yadav", amount: 31000, reason: "invoice", reason_note: "Invoice unsigned", evidence: "Bank portal shows the invoice pending signature.", held_since: day(20), owner_id: "p_sanjay", next_action: "", status: "released", release_ref: "UTR SBIN324118765", closed_at: now - 3 * D, created_by: "p_sanjay", created_at: now - 20 * D, updated_at: now - 3 * D });
plog("hold", "h1", "p_pooja", "added", "Bank MIS missing or not confirmed: Axis hasn't confirmed the case in its November MIS", now - 50 * 60_000);
plog("hold", "h2", "p_deepak", "added", "Recovery or clawback due: Earlier case foreclosed in 4 months", now - 41 * D);
plog("hold", "h2", "p_deepak", "release requested", "Asked Adityaman to approve the set-off.", now - 1 * D);
plog("hold", "h4", "p_sanjay", "released", "UTR SBIN324118765", now - 3 * D);
msg("t110", "p_pooja", "handler", "note", "Added to the Hold register as HOLD000001.", now - 50 * 60_000);

ins("missing_mis", { id: "mm1", number: 1, bank: "Axis", lan: "AX88012", dsa_code: "NBST400205", dsa_name: "Manoj Tiwari", disbursed_on: day(30), first_requested_on: day(14), bank_spoc: "Rahul S., Axis CPC Mumbai", last_followup_at: now - 5 * D, followups: 2, payout_impact: 52000, impact_note: "Payout held (HOLD000001)", owner_id: "p_vivek", status: "missing", created_by: "p_vivek", created_at: now - 14 * D, updated_at: now - 5 * D });
ins("missing_mis", { id: "mm2", number: 2, bank: "SBI", lan: "SB80233", dsa_code: "NBST400311", dsa_name: "Divya Krishnan", disbursed_on: day(18), first_requested_on: day(6), bank_spoc: "SBI alliance desk, Chennai", last_followup_at: now - 1 * D, followups: 1, payout_impact: 27500, impact_note: "Invoice can't be raised", owner_id: "p_ritu", status: "missing", created_by: "p_ritu", created_at: now - 6 * D, updated_at: now - 1 * D });
ins("missing_mis", { id: "mm3", number: 3, bank: "HDFC", lan: "HD55102", dsa_code: "NBST400101", dsa_name: "Suresh Yadav", disbursed_on: day(40), first_requested_on: day(25), bank_spoc: "HDFC CPC Pune", last_followup_at: now - 4 * D, followups: 3, payout_impact: 18400, impact_note: "", owner_id: "p_vivek", status: "received", closed_at: now - 2 * D, created_by: "p_vivek", created_at: now - 25 * D, updated_at: now - 2 * D });
plog("mis", "mm1", "p_vivek", "added", "Bank SPOC: Rahul S., Axis CPC Mumbai", now - 14 * D);
plog("mis", "mm1", "p_vivek", "followed up", "Mailed Rahul; he'll check with the MIS team.", now - 9 * D);
plog("mis", "mm1", "p_vivek", "followed up", "Called Rahul: the case is in their December MIS, not November. Asked for a confirmation mail.", now - 5 * D);
plog("mis", "mm2", "p_ritu", "added", "Bank SPOC: SBI alliance desk, Chennai", now - 6 * D);
plog("mis", "mm2", "p_ritu", "followed up", "Desk says the MIS goes out on Friday.", now - 1 * D);
plog("mis", "mm3", "p_vivek", "received", "In HDFC's December MIS.", now - 2 * D);
note("p_pooja", "hold.owner", "HOLD000001 (LAN AX88012, Axis) is yours to clear", "#registers:hold:h1", now - 50 * 60_000);
for (const p of ["p_arjun", "p_deepak", "p_vivek", "p_anita", "p_kavya", "p_neha"]) note(p, "incident.opened", "INC000001 opened: SBI partner portal: File status not updating for partner logins", "#incidents:i1", now - 2 * D - 4 * H, true);

// Phase 4b: bank rules (kept by Banking Alliance, with versions) and the Collections tracker.
const page = (id: string, bank: string, c: { grid: [string, string, string, string][]; caps: string; eligibility: string; conditions: string; documents: string; contacts: [string, string, string, string][]; vh: string }, versions: [number, string, string, number][]) => {
  const content = {
    bank,
    payoutGrid: c.grid.map(([product, condition, rate, note]) => ({ product, condition, rate, note })),
    caps: c.caps, eligibility: c.eligibility, conditions: c.conditions, documents: c.documents,
    contacts: c.contacts.map(([name, role, phone, email]) => ({ name, role, phone, email })),
    vhSummary: c.vh,
  };
  const last = versions[versions.length - 1];
  ins("bank_pages", { id, bank, bank_key: bank.toLowerCase(), version: last[0], payout_grid: JSON.stringify(content.payoutGrid), caps: c.caps, eligibility: c.eligibility,
    conditions: c.conditions, documents: c.documents, contacts: JSON.stringify(content.contacts), vh_summary: c.vh, active: 1, created_by: "p_vivek", updated_by: last[2],
    created_at: now - versions[0][3], updated_at: now - last[3] });
  for (const [v, note, by, ago] of versions) {
    // Older versions differ only where the note says: version 1 had the earlier grid rate.
    const snap = v === last[0] ? content : { ...content, payoutGrid: content.payoutGrid.map((g, i) => (i === 0 ? { ...g, rate: "0.50%" } : g)) };
    ins("bank_page_versions", { id: `bv_${id}_${v}`, page_id: id, version: v, snapshot: JSON.stringify(snap), note, edited_by: by, created_at: now - ago });
  }
};
// The bank catalog (made-up rates and codes; the live site copies the real NB Catalog).
{
  const C: [string, string, string, string, string, string, string, string, string, string][] = [
    // bank, class, product, group, code, payout, capping, pay type, cities, short condition
    ["Axis Bank", "Private", "Home Loan", "HL", "DEMOAX001", "0.55%", "", "MIS", "PAN India", "Payout on disbursed amount; balance transfer counts as fresh."],
    ["Axis Bank", "Private", "LAP", "LAP", "DEMOAX001", "0.80%", "₹8 lakh per file", "MIS", "Top 12 cities", "Self-occupied residential property only."],
    ["Bajaj Housing Finance", "NBFC", "Home Loan", "HL", "DEMOBH204", "0.65%", "", "MIS", "PAN India", "ROI under 9.5% gets the next slab down."],
    ["Bajaj Housing Finance", "NBFC", "Business Loan", "BL", "DEMOBH204", "1.75%", "", "Spot", "Mumbai, Pune, Bengaluru", "Paid within 7 days of disbursal."],
    ["HDFC Bank", "Private", "Home Loan", "HL", "DEMOHD118", "0.50%", "₹10 lakh per month", "MIS", "PAN India", "Processing fee waived cases get 0.10% less."],
    ["HDFC Bank", "Private", "LAP", "LAP", "DEMOHD118", "0.75%", "", "MIS", "PAN India", ""],
    ["SBI", "Public", "Home Loan", "HL", "DEMOSB330", "0.35%", "₹5 lakh per file", "MIS", "PAN India", "Payout on MIS received by the 20th."],
    ["Tata Capital", "NBFC", "Personal Loan", "PL", "DEMOTC071", "2.00%", "", "Spot", "PAN India", "Salaried applicants only."],
  ];
  C.forEach(([bank, cls, product, group, code, payout, capping, pay, cities, summary], i) =>
    ins("catalog_products", { id: `cat_${i + 1}`, source_row: i + 2, institution: bank, institution_class: cls, code, gross_net: "Net", product_type: product, variant: product,
      product_group: group, payout_timeline: pay === "Spot" ? "Within 7 days of disbursal" : "MIS basis, MIS received 15th to 20th", cities,
      conditions: summary ? `${summary}\nAny recovery or subvention by the bank is adjusted against the payout.` : "", distilled: summary, login_process: "",
      payment_type: pay, top_slab: "", payout, capping, clawback: "100% within 6 months of disbursal, 50% within 12 months." }));
  out.push(`UPDATE sync_state SET value = ${now - 600_000} WHERE key = 'catalog_copied';`, `UPDATE sync_state SET value = ${now - 3_600_000} WHERE key = 'catalog_source_synced';`);
}
page("b_hdfc", "HDFC Bank", {
  grid: [["Home loan", "Loan up to ₹75 lakh", "0.55%", ""], ["Home loan", "Loan above ₹75 lakh", "0.65%", "Capped at ₹1.5 lakh a case"], ["LAP", "Residential property", "0.75%", ""], ["Balance transfer", "With top-up", "0.40%", "On the transferred amount only"]],
  caps: "Payout capped at ₹1.5 lakh a case. No payout on cases cancelled within 90 days of disbursal.",
  eligibility: "Salaried: 2 years in current job, CIBIL 700+.\nSelf-employed: 3 years of ITR, business vintage 3 years.",
  conditions: "Payout is on the disbursed amount. Part-disbursed cases are paid on each tranche, in the month the bank's MIS shows it.",
  documents: "Sanction letter, disbursal memo and the bank's MIS line are needed before payout.",
  contacts: [["Neeraj K.", "CPC, Pune", "020 4000 1234", "cpc.pune@example.com"], ["Alliance desk", "Payout queries", "", "alliance@example.com"]],
  vh: "Home loan, LAP and balance transfer. Salaried customers need 2 years in their current job and a CIBIL score of 700+. Self-employed: 3 years of ITR.",
}, [[1, "First version", "p_vivek", 60 * D], [2, "Home loan rate up to ₹75 lakh raised from 0.50% to 0.55% from 1 Dec", "p_vivek", 4 * D]]);
page("b_sbi", "SBI", {
  grid: [["Home loan", "All amounts", "0.35%", "Paid quarterly"], ["Home loan (Maxgain)", "All amounts", "0.30%", ""]],
  caps: "₹50,000 a case.",
  eligibility: "Salaried and self-employed. Age at maturity up to 70.",
  conditions: "SBI pays NoBroker quarterly; DSA payouts follow the month after SBI pays.",
  documents: "Login receipt with the application number.",
  contacts: [["Alliance desk", "Chennai", "", "sbi.alliance@example.com"]],
  vh: "Home loans, salaried and self-employed. Payouts follow SBI's quarterly payment, so they arrive later than other banks'.",
}, [[1, "First version", "p_vivek", 45 * D]]);
page("b_axis", "Axis Bank", {
  grid: [["Home loan", "All amounts", "0.50%", ""], ["LAP", "Commercial property", "0.80%", ""]],
  caps: "",
  eligibility: "Self-employed LAP: 3 years of ITR.",
  conditions: "Cases missing from Axis's monthly MIS are paid once they appear in a later MIS.",
  documents: "Sanction letter; Axis MIS line.",
  contacts: [["Rahul S.", "CPC, Mumbai", "022 4000 5678", ""]],
  vh: "",
}, [[1, "First version", "p_vivek", 30 * D]]);
note("p_arjun", "bank.updated", "Bank rules for HDFC Bank updated (version 2): Payout grid. Home loan rate up to ₹75 lakh raised from 0.50% to 0.55% from 1 Dec", "#banks:b_hdfc", now - 4 * D);
note("p_deepak", "bank.updated", "Bank rules for HDFC Bank updated (version 2): Payout grid. Home loan rate up to ₹75 lakh raised from 0.50% to 0.55% from 1 Dec", "#banks:b_hdfc", now - 4 * D, true);

const mon = (back: number) => { const d = new Date(now + 5.5 * H); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - back); return d.toISOString().slice(0, 7); };
const track = (id: string, bank: string, month: string, r: Record<string, unknown>, lans: string[], by: string, ago: number) =>
  ins("collections_tracker", { id, bank, bank_key: bank.toLowerCase(), month, lans: JSON.stringify(lans), created_by: by, updated_by: by, created_at: now - ago - 5 * D, updated_at: now - ago, note: "", ...r });
track("c1", "HDFC Bank", mon(2), { invoice_no: "NBL/HDFC/0921", invoice_date: day(50), invoice_amount: 412500, received_amount: 412500, received_date: day(20), bank_ref: "UTR HDFC2391144", status: "received" }, ["HD55102", "HD55188", "HD55231"], "p_ritu", 20 * D);
track("c2", "HDFC Bank", mon(1), { invoice_no: "NBL/HDFC/1004", invoice_date: day(18), invoice_amount: 389000, received_amount: 250000, received_date: day(3), bank_ref: "UTR HDFC2400871", status: "part_received", note: "HDFC held ₹1.39 lakh for 4 cases pending their MIS confirmation." }, ["HD56010", "HD56044", "HD56102", "HD56119"], "p_ritu", 3 * D);
track("c3", "Axis Bank", mon(1), { invoice_no: "NBL/AXIS/0412", invoice_date: day(17), invoice_amount: 198000, status: "raised" }, ["AX87990", "AX88001"], "p_ritu", 17 * D);
track("c4", "SBI", mon(3), { invoice_no: "NBL/SBI/Q3", invoice_date: day(70), invoice_amount: 640000, status: "raised", note: "Quarterly invoice; SBI alliance desk says payment is in their next run." }, ["SB77120", "SB77188", "SB78001"], "p_vivek", 9 * D);
track("c5", "Axis Bank", mon(0), { status: "not_raised", note: "Waiting for Axis's MIS; AX88012 missing (MIS000001)." }, ["AX88012"], "p_ritu", 1 * D);
plog("tracker", "c2", "p_ritu", "updated", "Invoice raised → Part received; received — → 250000. HDFC held ₹1.39 lakh for 4 cases pending their MIS confirmation.", now - 3 * D);
plog("tracker", "c4", "p_vivek", "updated", "Quarterly invoice; SBI alliance desk says payment is in their next run.", now - 9 * D);

// Branding requests: a staff request delivered and waiting on its raiser, a VH's in progress, a DSA's accepted.
const brand = (id: string, n: number, r: Record<string, unknown>, events: [number, string, string | null, string | null][]) => {
  ins("branding_requests", { id, number: n, files: "[]", delivered: "[]", rounds: 0, status: "open", synced_at: now, ...r });
  events.forEach(([ago, label, note, by], i) => ins("branding_events", { id: `${id}_e${i}`, request_id: id, at: now - ago, label, note, by_label: by }));
};
brand("br1", 1, {
  raised_kind: "staff", raised_by: "p_arjun", raiser_name: "Arjun Rao", raiser_email: "arjun.rao@demo.nb360", raiser_team: "crm",
  title: "HDFC home loan rate card for DSAs", type: "poster", style: "infographic", audience: "all_vhs", catalog_bank: "HDFC Bank",
  brief: "One-page rate card for HDFC home loans from 1 Dec: payout up to ₹75 lakh is 0.55%, above is 0.45%. NoBroker Loans logo, HDFC logo, contact line for the CRM desk.",
  purpose: "WhatsApp to all VHs and their DSAs.", createve_as: "arjun.rao@demo.nb360", createve_code: "CVE-DEMO-1",
  stage: "delivered", stage_label: "Delivered", deadline: now - 1 * D, delivered: JSON.stringify([{ version: 1, driveLink: "https://drive.google.com/file/d/demo-rate-card/view" }]),
  delivered_at: now - 5 * H, created_at: now - 4 * D, updated_at: now - 5 * H,
}, [[4 * D, "Sent to Branding", null, "Arjun Rao"], [3 * D, "Accepted by Branding", "Deadline set.", "Branding"], [2 * D, "In progress", null, "Branding"], [5 * H, "Delivered", null, "Branding"]]);
ins("branding_codes", { code: "CVE-DEMO-1", request_id: "br1", round: 0 });
brand("br2", 2, {
  raised_kind: "vh", raiser_name: "Meera Pillai", raiser_email: "meera.pillai@demo.nb360", vh_code: "DSA00900001",
  title: "Standee for the Pune builders' meet", type: "event", audience: "one_vh",
  brief: "6 ft standee: 'Home loans from 8 banks, one desk'. Logos of HDFC, SBI, Axis, ICICI. QR code to Meera's help link.",
  purpose: "Builders' meet in Pune on the 14th.", createve_as: "brand.main@demo.nb360", createve_code: "CVE-DEMO-2",
  stage: "in_progress", stage_label: "In progress", deadline: now + 3 * D, created_at: now - 2 * D, updated_at: now - 1 * D,
}, [[2 * D, "Sent to Branding", null, "Meera Pillai (VH)"], [1.5 * D, "Accepted by Branding", "Deadline set.", "Branding"], [1 * D, "In progress", null, "Branding"]]);
ins("branding_codes", { code: "CVE-DEMO-2", request_id: "br2", round: 0 });
brand("br3", 3, {
  raised_kind: "dsa", ref: "DSAC000003-DEMO3K", raiser_name: "Suresh Yadav", vh_code: "DSA00900001",
  dsa_name: "Suresh Yadav", dsa_code: "NBST400101", dsa_mobile: "9811100101", dsa_email: "suresh.yadav@example.com", dsa_city: "Pune",
  title: "WhatsApp post: balance transfer offer", type: "poster", style: "minimalistic", audience: "one_vh",
  brief: "Square post: 'Moving your home loan? Lower EMI with a balance transfer.' Suresh's name and number at the bottom.",
  purpose: "Suresh's WhatsApp status and groups.", createve_as: "brand.main@demo.nb360", createve_code: "CVE-DEMO-3",
  stage: "delivered", stage_label: "Delivered", deadline: now - 6 * D, delivered: JSON.stringify([{ version: 1, driveLink: "https://drive.google.com/file/d/demo-bt-post/view" }]),
  delivered_at: now - 7 * D, status: "accepted", rating_speed: 4, rating_quality: 5, rating_comment: "Looks great, thank you.",
  closed_at: now - 6 * D, created_at: now - 10 * D, updated_at: now - 6 * D,
}, [[10 * D, "Sent to Branding", null, "Suresh Yadav (DSA)"], [7 * D, "Delivered", null, "Branding"], [6 * D, "Accepted and rated", "Speed 4/5, quality 5/5.", "Suresh Yadav (DSA)"]]);
ins("branding_codes", { code: "CVE-DEMO-3", request_id: "br3", round: 0 });
// A DSA's request waiting for their VH (Meera) to send it on to Branding.
brand("br4", 4, {
  raised_kind: "dsa", ref: "DSAC000004-DEMO4P", raiser_name: "Suresh Yadav", vh_code: "DSA00900001",
  dsa_name: "Suresh Yadav", dsa_code: "NBST400101", dsa_mobile: "9811100101", dsa_email: "suresh.yadav@example.com", dsa_city: "Pune",
  title: "Axis Bank: LAP poster for shop owners", type: "poster", style: "info_heavy", audience: "one_vh", catalog_bank: "Axis Bank",
  brief: "A4 poster for shop owners: loan against your shop or home, from Axis Bank. Suresh's name and number at the bottom.",
  purpose: "Printed for the Hadapsar market.", stage: "vh_review", stage_label: "Waiting for the VH", created_at: now - 3 * H, updated_at: now - 3 * H,
}, [[3 * H, "Raised", null, "Suresh Yadav (DSA)"]]);
// The catalog changed HDFC Bank's home loan payout after br1 was delivered: flagged to the Brand lead.
ins("branding_flags", { id: "fl1", request_id: "br1", bank: "HDFC Bank", change: "Home Loan: payout 0.55% → 0.50%", at: now - 2 * H });
ins("branding_events", { id: "br1_e9", request_id: "br1", at: now - 2 * H, label: "The NB Catalog changed HDFC Bank: flagged to the Brand lead", note: "Home Loan: payout 0.55% → 0.50%", by_label: "NB 360" });
// VH360's Creatives: shared with all VHs in CreateVE, and published Socials posts (made-up links).
ins("branding_library", { id: "cve:CVE-DEMO-9", kind: "creative", title: "Festive season: home loans from 8 banks", detail: "Poster", links: JSON.stringify([{ label: "Version 2", url: "https://drive.google.com/file/d/demo-festive/view" }]), at: now - 1 * D });
ins("branding_library", { id: "cve:CVE-DEMO-8", kind: "creative", title: "How a balance transfer lowers your EMI", detail: "Video", links: JSON.stringify([{ label: "Version 1", url: "https://drive.google.com/file/d/demo-bt-video/view" }]), at: now - 6 * D });
ins("branding_library", { id: "post:demo1", kind: "post", title: "Partner spotlight: Pune DSAs", detail: "LinkedIn", caption: "Meet the loan partners who closed 40 home loans this quarter.", links: JSON.stringify([{ label: "Open on LinkedIn", url: "https://www.linkedin.com/" }]), at: now - 2 * D });
out.push(`UPDATE sync_state SET value = ${now - 1_800_000} WHERE key = 'branding_library';`);

// Payouts tab and finance emails: two drafts waiting for Payouts, one sent.
const pm = mon(1);
const pay = (dsa: string, name: string, email: string, vh: string, lan: string, bank: string, amount: number, status: string, r: Record<string, unknown> = {}) =>
  ins("payout_rows", { id: `${pm}|${dsa}|${lan}`, month: pm, dsa_code: dsa, dsa_name: name, dsa_email: email, vh_email: `${vh}@demo.nb360`, lan, bank, amount, status, present: 1, first_seen: now - 9 * D, changed_at: now - 1 * D, ...r });
pay("NBST400101", "Suresh Yadav", "suresh.yadav@example.com", "meera.pillai", "HD56010", "HDFC Bank", 18400, "processed", { paid_date: day(1), utr: "NBL5521901" });
pay("NBST400101", "Suresh Yadav", "suresh.yadav@example.com", "meera.pillai", "HD56044", "HDFC Bank", 9200, "on_hold", { hold_reason: "Waiting for HDFC's MIS confirmation" });
pay("NBST400205", "Manoj Tiwari", "manoj.tiwari@example.com", "karan.malhotra", "AX87990", "Axis Bank", 12750, "processed", { paid_date: day(4), utr: "NBL5519020" });
pay("NBST400311", "Divya Krishnan", "divya.k@example.com", "lakshmi.reddy", "SB77188", "SBI", 22000, "pending");
const sign = "\n\nRegards,\nPayouts team\nNoBroker Loans";
const mail = (id: string, kind: string, dedupe: string, dsa: string, name: string, to: string, cc: string, subject: string, body: string, lans: string[], r: Record<string, unknown> = {}) =>
  ins("finance_emails", { id, kind, dedupe, month: pm, dsa_code: dsa, dsa_name: name, to_email: to, cc_email: cc, subject, body, rows: JSON.stringify(lans.map((l) => `${pm}|${dsa}|${l}`)), status: "draft", created_at: now - 1 * D, updated_at: now - 1 * D, ...r });
mail("fe1", "processed", `processed:${pm}|NBST400101|HD56010:NBL5521901:${day(1)}`, "NBST400101", "Suresh Yadav", "suresh.yadav@example.com", "meera.pillai@demo.nb360",
  "Payout processed: HD56010, HDFC Bank", `Dear Suresh Yadav,\n\nYour payout for HD56010 (HDFC Bank) of ₹18,400 has been processed on ${day(1)}. UTR: NBL5521901.${sign}`, ["HD56010"]);
mail("fe2", "on_hold", `on_hold:${pm}|NBST400101|HD56044:Waiting for HDFC's MIS confirmation`, "NBST400101", "Suresh Yadav", "suresh.yadav@example.com", "meera.pillai@demo.nb360",
  "Payout on hold: HD56044, HDFC Bank", `Dear Suresh Yadav,\n\nYour payout for HD56044 (HDFC Bank) of ₹9,200 is on hold. Reason: Waiting for HDFC's MIS confirmation.\n\nWe'll write again once it's released.${sign}`, ["HD56044"]);
mail("fe3", "processed", `processed:${pm}|NBST400205|AX87990:NBL5519020:${day(4)}`, "NBST400205", "Manoj Tiwari", "manoj.tiwari@example.com", "karan.malhotra@demo.nb360",
  "Payout processed: AX87990, Axis Bank", `Dear Manoj Tiwari,\n\nYour payout for AX87990 (Axis Bank) of ₹12,750 has been processed on ${day(4)}. UTR: NBL5519020.${sign}`, ["AX87990"],
  { status: "sent", sent_by: "Deepak Nair", sent_at: now - 3 * D, message_id: "demo-1", updated_at: now - 3 * D });
out.push(`INSERT INTO sync_state (key, value) VALUES ('payouts_baseline', ${now - 9 * D}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
out.push(`INSERT INTO sync_state (key, value) VALUES ('payouts_synced_at', ${now - 20 * 60_000}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);

out.push(`INSERT INTO sync_state (key, value) VALUES ('vh_directory', ${now}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
return out;
}
