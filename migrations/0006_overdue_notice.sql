-- When vertical admins were told a ticket passed its deadline (once per ticket).
ALTER TABLE tickets ADD COLUMN overdue_notified_at INTEGER;
