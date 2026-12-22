-- People come from the NB360 tab of the NB360 Google Sheet (Apps Script posts a snapshot to /directory/sync).
-- admin_of: JSON list of the verticals a person administers (column H of the sheet).
ALTER TABLE people ADD COLUMN admin_of TEXT NOT NULL DEFAULT '[]';
ALTER TABLE people ADD COLUMN directory_synced_at INTEGER;
CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
