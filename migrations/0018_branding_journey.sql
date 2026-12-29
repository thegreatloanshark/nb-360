-- The Branding journey, end to end.
-- 1. A DSA's request waits for their VH, who sends it on to Branding or declines it.
-- 2. A request can name the bank it's about (from the NB Catalog), so a change to that bank's payout or conditions
--    flags its delivered creatives to the Brand lead.
-- 3. VH360's Creatives tab: what Branding shared with all VHs, and published Socials posts, copied from CreateVE.

ALTER TABLE branding_requests ADD COLUMN catalog_bank TEXT;          -- the lender's name as the NB Catalog has it
ALTER TABLE branding_requests ADD COLUMN declined_by TEXT;           -- 'vh' or 'branding', when declined
CREATE INDEX IF NOT EXISTS branding_bank ON branding_requests (catalog_bank);

-- Each lender's catalog entry as last copied: a fingerprint, and each product's payout, to say what changed.
CREATE TABLE IF NOT EXISTS catalog_bank_state (
  institution TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  payouts TEXT NOT NULL,                     -- {"Home Loan · HL Tier1": "0.90%", ...}
  updated_at INTEGER NOT NULL
);

-- A delivered creative whose bank's catalog entry has changed since: for the Brand lead to refresh or withdraw.
CREATE TABLE IF NOT EXISTS branding_flags (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  bank TEXT NOT NULL,
  change TEXT NOT NULL,
  at INTEGER NOT NULL,
  handled_at INTEGER,
  handled_by TEXT,
  handled_note TEXT
);
CREATE INDEX IF NOT EXISTS branding_flags_open ON branding_flags (handled_at, at);

-- CreateVE's library for VHs: creatives the Brand lead shared with all VHs, and published Socials posts.
CREATE TABLE IF NOT EXISTS branding_library (
  id TEXT PRIMARY KEY,                       -- cve:<tracking code> or post:<id>
  kind TEXT NOT NULL,                        -- creative | post
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',           -- the type, or the platform
  caption TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '[]',          -- [{label, url}]
  thumb TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS branding_library_at ON branding_library (at);

-- When each VH last opened Creatives, for the count of new ones on the tab.
ALTER TABLE vhs ADD COLUMN creatives_seen_at INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO sync_state (key, value) VALUES ('branding_library', 0);
