-- DSA tickets: raised from the public /dsa form (no sign-in) and followed by their reference (like a PNR).
-- DSA tickets use negative numbers (-1 = DSAT000001). ref is what the DSA keeps, e.g. DSAT000001-KQ7M:
-- the number plus a random suffix, so a ticket can't be found by counting. NULL for internal tickets.
ALTER TABLE tickets ADD COLUMN ref TEXT;
ALTER TABLE tickets ADD COLUMN dsa_name TEXT;
ALTER TABLE tickets ADD COLUMN dsa_firm TEXT;
ALTER TABLE tickets ADD COLUMN dsa_mobile TEXT;
ALTER TABLE tickets ADD COLUMN dsa_email TEXT;
ALTER TABLE tickets ADD COLUMN dsa_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS tickets_ref ON tickets(ref) WHERE ref IS NOT NULL;
-- Stands in as raiser and message author for DSA tickets (never signs in, never notified).
INSERT OR IGNORE INTO people (id, name, email, role, active, super_admin, created_at)
VALUES ('p_dsa', 'DSA', 'dsa@nb360.invalid', 'dsa', 0, 0, 1797379200000);
