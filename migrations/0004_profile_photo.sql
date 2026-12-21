-- Profile photo (uploaded to Clerk from the profile window), shown next to the person's name in tickets.
ALTER TABLE people ADD COLUMN image_url TEXT;
-- 0002 seeded the first two people with a 2025 date by mistake; they were added on 16 Dec 2026.
UPDATE people SET created_at = 1797379200000, joined_at = 1797379200000
  WHERE id IN ('p_shivankur', 'p_adityaman') AND created_at = 1765843200000;
