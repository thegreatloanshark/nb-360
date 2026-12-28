-- Phase 3: Location (Team table column D), City Ops scope, staff-only notes, delete and merge.
-- people.locations: JSON list of the cities in the person's Location cell (Team table).
ALTER TABLE people ADD COLUMN locations TEXT NOT NULL DEFAULT '[]';
-- tickets.location: where the case is. A DSA query uses the DSA's city; any other ticket its raiser's Location,
-- or the ticket it was passed on from. Comma-separated when the raiser covers several cities.
ALTER TABLE tickets ADD COLUMN location TEXT;
UPDATE tickets SET location = TRIM(dsa_city) WHERE dsa_city IS NOT NULL AND TRIM(dsa_city) <> '';
-- A super admin can delete a test or duplicate ticket (status 'deleted', kept for the record and the sheet)
-- or merge it into another (closed, merged_into set). Both need a reason.
ALTER TABLE tickets ADD COLUMN deleted_at INTEGER;
ALTER TABLE tickets ADD COLUMN deleted_by TEXT;
ALTER TABLE tickets ADD COLUMN delete_reason TEXT;
ALTER TABLE tickets ADD COLUMN merged_into TEXT;
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status);
