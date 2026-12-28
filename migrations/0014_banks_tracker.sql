-- Phase 4b: the bank rules library (one page per bank, kept by Banking Alliance, with dated versions) and the
-- Collections invoice and receipt tracker (one row per bank per month, kept by Collections and Banking Alliance).

CREATE TABLE IF NOT EXISTS bank_pages (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  bank_key TEXT NOT NULL UNIQUE,           -- lower-case, single spaces: matches tickets' and routing's bank key
  version INTEGER NOT NULL DEFAULT 1,
  payout_grid TEXT NOT NULL DEFAULT '[]',  -- JSON rows: product, condition, rate, note
  caps TEXT NOT NULL DEFAULT '',
  eligibility TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  documents TEXT NOT NULL DEFAULT '',
  contacts TEXT NOT NULL DEFAULT '[]',     -- JSON rows: name, role, phone, email
  vh_summary TEXT NOT NULL DEFAULT '',     -- what VHs see in VH360; empty = not shown to VHs
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES people(id),
  updated_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Every saved version of a bank page, whole, with what changed.
CREATE TABLE IF NOT EXISTS bank_page_versions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES bank_pages(id),
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,                  -- JSON of the page's content at this version
  note TEXT NOT NULL DEFAULT '',
  edited_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  UNIQUE (page_id, version)
);

CREATE TABLE IF NOT EXISTS collections_tracker (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  bank_key TEXT NOT NULL,
  month TEXT NOT NULL,                     -- YYYY-MM: the month of cases the invoice covers
  invoice_no TEXT,
  invoice_date TEXT,                       -- YYYY-MM-DD
  invoice_amount REAL,
  received_amount REAL,
  received_date TEXT,                      -- YYYY-MM-DD
  bank_ref TEXT,
  lans TEXT NOT NULL DEFAULT '[]',         -- JSON list of LANs (upper case) the invoice covers
  status TEXT NOT NULL DEFAULT 'not_raised', -- not_raised | raised | part_received | received
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES people(id),
  updated_by TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (bank_key, month)
);
CREATE INDEX IF NOT EXISTS tracker_month ON collections_tracker(month);
