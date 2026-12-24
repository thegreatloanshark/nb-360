-- VH360 DSA desk: VHs from the Referrals directory, each with a personal DSA help link.
CREATE TABLE IF NOT EXISTS vhs (
  dsa_code     TEXT PRIMARY KEY,          -- the VH's own DSA code in the Referrals directory, e.g. DSA00102006
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  mobile       TEXT NOT NULL DEFAULT '',
  role         TEXT NOT NULL DEFAULT 'vh', -- vh | team | super_admin (as in Referrals)
  active       INTEGER NOT NULL DEFAULT 1,
  slug         TEXT NOT NULL UNIQUE,      -- the help link: /h/<slug>
  clerk_user_id TEXT,                     -- filled on first sign-in
  synced_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vhs_email ON vhs(email);
-- Which VH a DSA query belongs to; and the DSA's city (for City Ops later).
ALTER TABLE tickets ADD COLUMN vh_code TEXT;
ALTER TABLE tickets ADD COLUMN dsa_city TEXT;
ALTER TABLE tickets ADD COLUMN raised_via TEXT; -- link | vh | crm (who opened a DSA ticket)
CREATE INDEX IF NOT EXISTS tickets_vh ON tickets(vh_code);
-- Who wrote a message when it isn't a staff person: 'dsa' or 'vh:<dsa_code>'.
ALTER TABLE ticket_messages ADD COLUMN outside_author TEXT;
-- Files on tickets, stored in R2 (bucket nb360-files). Uploaded first, then attached to a ticket and message.
CREATE TABLE IF NOT EXISTS attachments (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT REFERENCES tickets(id),
  message_id  TEXT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploader    TEXT NOT NULL,             -- person id, 'dsa' or 'vh:<dsa_code>'
  claim       TEXT NOT NULL,             -- random; whoever uploaded must show it to attach
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_ticket ON attachments(ticket_id);
INSERT OR IGNORE INTO sync_state (key, value) VALUES ('vh_directory', 0);
