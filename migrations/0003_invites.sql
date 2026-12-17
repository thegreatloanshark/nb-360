-- Clerk invitations: each person gets one invite email (no resend), valid for 15 days.
ALTER TABLE people ADD COLUMN invited_at INTEGER;
ALTER TABLE people ADD COLUMN invite_expires_at INTEGER;
ALTER TABLE people ADD COLUMN clerk_invitation_id TEXT;
-- Set the first time the person opens NB 360 after signing in.
ALTER TABLE people ADD COLUMN joined_at INTEGER;
-- The two people who already had Clerk accounts before invites existed.
UPDATE people SET joined_at = created_at WHERE id IN ('p_shivankur', 'p_adityaman');
