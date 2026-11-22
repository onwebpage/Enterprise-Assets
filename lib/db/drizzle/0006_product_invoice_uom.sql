-- Product UOM already lives on inv_products.unit. Keep that column and all
-- existing values intact; this adds an org-scoped custom unit catalog and
-- nullable invoice-line snapshots so historical invoices stay unaltered.
CREATE TABLE IF NOT EXISTS inv_custom_units (
  id serial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS inv_custom_units_org_name_uidx
  ON inv_custom_units (org_id, lower(name));

ALTER TABLE ar_invoice_lines
  ADD COLUMN IF NOT EXISTS unit text;

ALTER TABLE inv_products
  ALTER COLUMN unit SET DEFAULT 'PCS';

