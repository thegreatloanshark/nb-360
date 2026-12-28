-- Phase 4c: Branding requests that become CreateVE tasks, and the Payouts team's finance emails.

-- One Branding request, as its requester follows it. CreateVE does the work; this keeps what the requester sees.
CREATE TABLE IF NOT EXISTS branding_requests (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,            -- shown as NBBR000001
  ref TEXT UNIQUE,                           -- a DSA's status reference (DSAC000001-ABC234); null for staff and VHs
  raised_kind TEXT NOT NULL,                 -- staff | vh | dsa
  raised_by TEXT,                            -- people.id, for staff
  raiser_name TEXT NOT NULL,
  raiser_email TEXT,
  raiser_team TEXT,                          -- the staff member's team
  vh_code TEXT,                              -- the VH the request belongs to (a VH's own, or their DSA's)
  dsa_name TEXT, dsa_code TEXT, dsa_mobile TEXT, dsa_email TEXT, dsa_city TEXT,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  style TEXT,
  brief TEXT NOT NULL,
  purpose TEXT NOT NULL,
  audience TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '[]',          -- Google Drive links
  createve_as TEXT,                          -- the requester email CreateVE knows this request by
  createve_code TEXT,                        -- the tracking code of the current round in CreateVE
  stage TEXT NOT NULL DEFAULT 'sending',     -- sending, or CreateVE's stage
  stage_label TEXT NOT NULL DEFAULT 'Sending to Branding',
  deadline INTEGER,                          -- set by the Branding admin in CreateVE
  delivered TEXT NOT NULL DEFAULT '[]',      -- [{version, driveLink}]
  delivered_at INTEGER,                      -- first delivered in the current round
  decline_reason TEXT,
  changes_asked TEXT,                        -- Branding asked the requester to change the brief
  rounds INTEGER NOT NULL DEFAULT 0,         -- rounds of changes asked for after delivery
  extra_round TEXT,                          -- null, or 'asked' while the Brand lead decides on a third round
  extra_brief TEXT,                          -- the changes waiting for the Brand lead
  extra_files TEXT,
  status TEXT NOT NULL DEFAULT 'open',       -- open | accepted | closed | declined
  rating_speed INTEGER,
  rating_quality INTEGER,
  rating_comment TEXT,
  closed_at INTEGER,
  closed_by TEXT,
  close_note TEXT,
  synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS branding_status ON branding_requests (status, updated_at);
CREATE INDEX IF NOT EXISTS branding_raiser ON branding_requests (raised_by);
CREATE INDEX IF NOT EXISTS branding_vh ON branding_requests (vh_code);

-- Every CreateVE tracking code a request has had (the first, then one per round of changes).
CREATE TABLE IF NOT EXISTS branding_codes (
  code TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  round INTEGER NOT NULL
);

-- What happened, for the request's timeline.
CREATE TABLE IF NOT EXISTS branding_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  label TEXT NOT NULL,
  note TEXT,
  by_label TEXT
);
CREATE INDEX IF NOT EXISTS branding_events_req ON branding_events (request_id, at);

-- Calls to CreateVE still to make: tried at once, then again every hour until they go through.
CREATE TABLE IF NOT EXISTS branding_outbox (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  op TEXT NOT NULL,                          -- submit | changes | revise
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);

-- The Payouts tab of the NB360 sheet, one row per case, as the Apps Script last sent it.
CREATE TABLE IF NOT EXISTS payout_rows (
  id TEXT PRIMARY KEY,                       -- month|DSA code|LAN
  month TEXT NOT NULL,
  dsa_code TEXT NOT NULL,
  dsa_name TEXT NOT NULL,
  dsa_email TEXT,
  vh_email TEXT,
  lan TEXT NOT NULL,
  bank TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,                      -- processed | on_hold | pending
  paid_date TEXT,
  utr TEXT,
  hold_reason TEXT,
  present INTEGER NOT NULL DEFAULT 1,        -- 0 once the row is no longer on the sheet
  first_seen INTEGER NOT NULL,
  changed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payout_rows_month ON payout_rows (month, dsa_code);

-- Finance emails: drafted by NB 360, checked and sent by Payouts.
CREATE TABLE IF NOT EXISTS finance_emails (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                        -- processed | on_hold | statement | invoice_request
  dedupe TEXT NOT NULL UNIQUE,               -- one email per event
  month TEXT NOT NULL,
  dsa_code TEXT NOT NULL,
  dsa_name TEXT NOT NULL,
  to_email TEXT,
  cc_email TEXT,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  rows TEXT NOT NULL DEFAULT '[]',           -- payout_rows ids it covers
  status TEXT NOT NULL DEFAULT 'draft',      -- draft | sent | failed | discarded
  error TEXT,
  message_id TEXT,
  edited_by TEXT,
  sent_by TEXT,
  sent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS finance_emails_status ON finance_emails (status, created_at);
