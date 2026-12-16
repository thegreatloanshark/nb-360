-- The first two people: Shivankur Ghosh (super admin, "God mode": raises, handles and closes any
-- ticket, sees everything) and Adityaman Patra (leadership: sees every ticket). Both get escalations.
INSERT OR IGNORE INTO people (id, name, email, role, active, super_admin, created_at) VALUES
  ('p_shivankur', 'Shivankur Ghosh', 'shivankur.ghosh@nobroker.in', 'branding', 1, 1, 1765843200000),
  ('p_adityaman', 'Adityaman Patra', 'adityaman.patra@nobroker.in', 'leadership', 1, 0, 1765843200000);
