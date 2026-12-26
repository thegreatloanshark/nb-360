-- Phase 2 (26 Dec 2026): issue families, priority with acknowledge and first-action targets, case identifiers,
-- duplicates, Resolved (with evidence) before Closed, reopening, and escalation levels L1–L4.
ALTER TABLE tickets ADD COLUMN family TEXT;                 -- E01..E12; older tickets take it from their query type
ALTER TABLE tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'P2';
ALTER TABLE tickets ADD COLUMN ack_due INTEGER;
ALTER TABLE tickets ADD COLUMN first_action_due INTEGER;
ALTER TABLE tickets ADD COLUMN acknowledged_at INTEGER;
ALTER TABLE tickets ADD COLUMN first_action_at INTEGER;
ALTER TABLE tickets ADD COLUMN ack_late_notified_at INTEGER;
ALTER TABLE tickets ADD COLUMN case_lan TEXT;               -- the DSA code goes in dsa_code, as on DSA tickets
ALTER TABLE tickets ADD COLUMN case_bank TEXT;
ALTER TABLE tickets ADD COLUMN case_invoice_no TEXT;
ALTER TABLE tickets ADD COLUMN case_amount REAL;
ALTER TABLE tickets ADD COLUMN case_date TEXT;              -- YYYY-MM-DD: disbursement, upload or first-pending date
ALTER TABLE tickets ADD COLUMN duplicate_of TEXT REFERENCES tickets(id);
ALTER TABLE tickets ADD COLUMN resolved_at INTEGER;         -- status 'resolved': the team says it is fixed
ALTER TABLE tickets ADD COLUMN resolved_by TEXT;
ALTER TABLE tickets ADD COLUMN resolution TEXT;             -- JSON {evidence: [{label, value}], note}
ALTER TABLE tickets ADD COLUMN reopened_at INTEGER;
ALTER TABLE tickets ADD COLUMN reopen_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN esc_level INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tickets ADD COLUMN l2_at INTEGER;
ALTER TABLE tickets ADD COLUMN l3_at INTEGER;
ALTER TABLE tickets ADD COLUMN external_wait TEXT;          -- L4: the bank or vendor that must act
ALTER TABLE tickets ADD COLUMN external_wait_at INTEGER;
-- Tickets escalated under the old 3-day rule went to Leadership: that is L3 now.
UPDATE tickets SET esc_level = 3, l3_at = escalated_at WHERE escalated_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS tickets_case ON tickets(case_lan, case_bank);
CREATE INDEX IF NOT EXISTS tickets_invoice ON tickets(case_invoice_no);
-- Settings super admins will edit (holidays: JSON list of YYYY-MM-DD).
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
