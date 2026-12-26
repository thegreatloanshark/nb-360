-- Phase 2b: how new tickets reach each answering team's people, away status, reply templates, and new alerts.
-- One row per answering team. mode: manual (the team's queue) | bank | raiser | vh. rules: JSON key -> person id.
CREATE TABLE IF NOT EXISTS routing (
  team        TEXT PRIMARY KEY,
  mode        TEXT NOT NULL DEFAULT 'manual',
  rules       TEXT NOT NULL DEFAULT '{}',
  updated_at  INTEGER,
  updated_by  TEXT
);
-- Away: routing skips the person; their new work goes to the admin's queue.
ALTER TABLE people ADD COLUMN away INTEGER NOT NULL DEFAULT 0;
ALTER TABLE people ADD COLUMN away_note TEXT;
ALTER TABLE people ADD COLUMN away_since INTEGER;
-- Saved replies, shared by a team and edited by its admins.
CREATE TABLE IF NOT EXISTS reply_templates (
  id          TEXT PRIMARY KEY,
  team        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT
);
CREATE INDEX IF NOT EXISTS reply_templates_team ON reply_templates(team);
-- Told once when a ticket stays unassigned too long; how a new ticket was routed.
ALTER TABLE tickets ADD COLUMN unassigned_notified_at INTEGER;
ALTER TABLE tickets ADD COLUMN routed TEXT;
-- The Monday summary: the start of the last week it covered.
INSERT OR IGNORE INTO sync_state (key, value) VALUES ('weekly_summary', 0);
