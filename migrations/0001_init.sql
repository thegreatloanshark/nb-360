-- NB 360 on Cloudflare D1: people, query tickets, their threads, and top notifications.
-- Times are milliseconds since 1970 (UTC), like Date.now().

CREATE TABLE people (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL UNIQUE,          -- stored lower-case
  role        TEXT NOT NULL,                 -- crm | payouts | banking_alliance | collections | branding | leadership | staff | operations
  active      INTEGER NOT NULL DEFAULT 1,
  super_admin INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX people_role ON people(role, active);

CREATE TABLE tickets (
  id                TEXT PRIMARY KEY,
  number            INTEGER NOT NULL UNIQUE,  -- shown as NBLT000042
  raised_by         TEXT NOT NULL REFERENCES people(id),
  from_team         TEXT NOT NULL,
  to_team           TEXT NOT NULL,
  category          TEXT NOT NULL,
  other_text        TEXT,
  case_type         TEXT,                     -- mis | spot
  subject           TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  details           TEXT NOT NULL DEFAULT '[]', -- JSON [{label, value}]
  deadline          INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open',      -- open | closed
  waiting_on        TEXT NOT NULL DEFAULT 'handler',   -- handler | raiser
  parent_id         TEXT REFERENCES tickets(id),
  assignee_id       TEXT REFERENCES people(id),
  created_at        INTEGER NOT NULL,
  last_activity_at  INTEGER NOT NULL,
  closed_at         INTEGER,
  rating_tat        INTEGER,
  rating_quality    INTEGER,
  rating_comment    TEXT,
  escalated_at      INTEGER,
  escalated_by      TEXT REFERENCES people(id),  -- set when escalated by hand; empty for the 3-day job
  escalation_reason TEXT
);
CREATE INDEX tickets_to ON tickets(to_team, status);
CREATE INDEX tickets_from ON tickets(from_team, status);
CREATE INDEX tickets_assignee ON tickets(assignee_id, status);
CREATE INDEX tickets_status_deadline ON tickets(status, deadline);
CREATE INDEX tickets_parent ON tickets(parent_id);

CREATE TABLE ticket_messages (
  id         TEXT PRIMARY KEY,
  ticket_id  TEXT NOT NULL REFERENCES tickets(id),
  author_id  TEXT NOT NULL REFERENCES people(id),
  side       TEXT NOT NULL,               -- raiser | handler
  kind       TEXT NOT NULL,               -- message | closed | passed_on | assigned | escalated
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX ticket_messages_ticket ON ticket_messages(ticket_id, created_at);

CREATE TABLE notifications (
  id         TEXT PRIMARY KEY,
  person_id  TEXT NOT NULL REFERENCES people(id),
  kind       TEXT,
  title      TEXT NOT NULL,
  link       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX notifications_person ON notifications(person_id, created_at);
