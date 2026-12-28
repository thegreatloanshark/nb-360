-- The NB Catalog's payout conditions (lender codes and payouts per bank and product), copied from the catalog's
-- Supabase feed (Core Sheet of the BA team's catalogue feed). NB 360 replaces the whole set on each sync; nobody
-- edits it here. Staff, VHs (VH360) and DSAs (their VH's help link) read it.
CREATE TABLE IF NOT EXISTS catalog_products (
  id TEXT PRIMARY KEY,
  source_row INTEGER NOT NULL DEFAULT 0,
  institution TEXT NOT NULL,
  institution_class TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  gross_net TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL DEFAULT '',
  variant TEXT NOT NULL DEFAULT '',
  product_group TEXT NOT NULL DEFAULT '',
  payout_timeline TEXT NOT NULL DEFAULT '',
  cities TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  distilled TEXT NOT NULL DEFAULT '',
  login_process TEXT NOT NULL DEFAULT '',
  payment_type TEXT NOT NULL DEFAULT '',
  top_slab TEXT NOT NULL DEFAULT '',
  payout TEXT NOT NULL DEFAULT '',
  capping TEXT NOT NULL DEFAULT '',
  clawback TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS catalog_products_institution ON catalog_products (institution COLLATE NOCASE, source_row);
-- When NB 360 last copied the catalog, and when the catalog itself was last synced from its sheet (ms).
INSERT OR IGNORE INTO sync_state (key, value) VALUES ('catalog_copied', 0);
INSERT OR IGNORE INTO sync_state (key, value) VALUES ('catalog_source_synced', 0);
