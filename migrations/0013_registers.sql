-- Phase 4a: incidents (one record for a shared outage, with the tickets it affects), the Hold register and the
-- Missing-MIS register. Payouts, Banking Alliance and BFA keep both registers; every staff member reads them.

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,          -- INC + 6 digits
  title TEXT NOT NULL,
  affects TEXT NOT NULL,                   -- the bank portal or system, e.g. "BOM portal", "PAN verification (ONGRID)"
  kind TEXT NOT NULL,                      -- bank | system | vendor | other
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',     -- open | workaround | restored | verified
  owner_team TEXT NOT NULL,                -- the team working it
  started_at INTEGER NOT NULL,             -- when it began, which can be before anyone raised it
  workaround TEXT,
  workaround_at INTEGER,
  restored_at INTEGER,
  verified_at INTEGER,
  show_vh INTEGER NOT NULL DEFAULT 1,      -- VHs see a notice in VH360 while it is open
  opened_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS incidents_status ON incidents(status);
ALTER TABLE tickets ADD COLUMN incident_id TEXT REFERENCES incidents(id);
CREATE INDEX IF NOT EXISTS tickets_incident ON tickets(incident_id);

CREATE TABLE IF NOT EXISTS holds (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,          -- HOLD + 6 digits
  lan TEXT NOT NULL,
  bank TEXT NOT NULL,
  dsa_code TEXT,
  dsa_name TEXT,
  amount REAL,                             -- payout held
  reason TEXT NOT NULL,                    -- a reason code; never blank
  reason_note TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  held_since TEXT NOT NULL,                -- YYYY-MM-DD
  owner_id TEXT REFERENCES people(id),
  next_action TEXT NOT NULL DEFAULT '',
  next_action_due TEXT,                    -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'on_hold',  -- on_hold | release_requested | released | recovered | cancelled
  recovery_amount REAL,
  release_ref TEXT,                        -- UTR, approval or recovery reference
  closed_at INTEGER,
  ticket_id TEXT REFERENCES tickets(id),   -- the ticket it was added from, if any
  created_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS holds_lan ON holds(lan);
CREATE INDEX IF NOT EXISTS holds_status ON holds(status);

CREATE TABLE IF NOT EXISTS missing_mis (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,          -- MIS + 6 digits
  bank TEXT NOT NULL,
  lan TEXT NOT NULL,
  dsa_code TEXT,
  dsa_name TEXT,
  disbursed_on TEXT,                       -- YYYY-MM-DD
  first_requested_on TEXT NOT NULL,        -- YYYY-MM-DD: when MIS was first asked of the bank
  bank_spoc TEXT NOT NULL DEFAULT '',
  last_followup_at INTEGER,
  followups INTEGER NOT NULL DEFAULT 0,
  payout_impact REAL,                      -- payout waiting on this MIS
  impact_note TEXT NOT NULL DEFAULT '',
  owner_id TEXT REFERENCES people(id),
  status TEXT NOT NULL DEFAULT 'missing',  -- missing | received | not_needed
  closed_at INTEGER,
  ticket_id TEXT REFERENCES tickets(id),
  created_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mis_lan ON missing_mis(lan);
CREATE INDEX IF NOT EXISTS mis_status ON missing_mis(status);

-- The history of each incident and register entry: updates, follow-ups, status changes.
CREATE TABLE IF NOT EXISTS register_log (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                      -- incident | hold | mis
  row_id TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES people(id),
  action TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS register_log_row ON register_log(kind, row_id, created_at);
