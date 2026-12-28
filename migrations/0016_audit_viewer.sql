-- The Audit log is read by one named person only, not every super admin (decided 28 Dec 2026).
-- audit_viewer marks that person; it isn't synced from the NB360 sheet, so a sync never changes it.
ALTER TABLE people ADD COLUMN audit_viewer INTEGER NOT NULL DEFAULT 0;
UPDATE people SET audit_viewer = 1 WHERE email = 'shivankur.ghosh@nobroker.in';
