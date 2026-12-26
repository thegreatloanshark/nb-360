-- Audit log of administrative actions: settings changes, closing, assigning, reopening, escalating, priority and
-- deadline changes, invites. Read by super admins. Not a record of browsing, typing or scrolling.
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_id TEXT,              -- the staff member, if one acted
  actor_label TEXT NOT NULL,  -- their name, or e.g. "NB 360 (automatic)", "Suresh Yadav (DSA)"
  action TEXT NOT NULL,       -- setting.change, ticket.close, ticket.assign, ticket.reopen, ticket.escalate, ticket.priority, ticket.deadline, invite.send
  ticket_id TEXT,
  target TEXT NOT NULL,       -- the ticket number, setting or person acted on
  old_value TEXT,
  new_value TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log(action, at);
