// Generated from scripts/setup-advanced-financial-accounting.sql. Keep the embedded startup migration in sync.
import { pool } from "@workspace/db";
export async function ensureAdvancedFinanceSchema(): Promise<void> {
  await pool.query(`-- Additive migration. Existing users, journal entries, and balances are untouched.
CREATE TABLE IF NOT EXISTS finance_ledgers (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  gaap text NOT NULL,
  currency text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  requires_approval boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS finance_ledgers_one_primary_idx ON finance_ledgers(org_id) WHERE is_primary;

CREATE TABLE IF NOT EXISTS finance_advanced_entries (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  ledger_id bigint NOT NULL,
  entry_date date NOT NULL,
  reference text,
  memo text NOT NULL,
  source_type text NOT NULL DEFAULT 'manual',
  source_id text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','posted')),
  reversal_of bigint REFERENCES finance_advanced_entries(id) ON DELETE RESTRICT,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  approved_by integer REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  posted_by integer REFERENCES users(id) ON DELETE SET NULL,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ledger_id, source_type, source_id),
  UNIQUE (reversal_of),
  FOREIGN KEY (ledger_id, org_id) REFERENCES finance_ledgers(id, org_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS finance_advanced_entries_report_idx ON finance_advanced_entries(org_id, ledger_id, status, entry_date);

CREATE TABLE IF NOT EXISTS finance_advanced_lines (
  id bigserial PRIMARY KEY,
  entry_id bigint NOT NULL REFERENCES finance_advanced_entries(id) ON DELETE RESTRICT,
  account_id integer NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  debit numeric(18,2) NOT NULL DEFAULT 0,
  credit numeric(18,2) NOT NULL DEFAULT 0,
  currency text NOT NULL,
  transaction_amount numeric(18,2) NOT NULL,
  exchange_rate numeric(20,8) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  description text,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS finance_advanced_lines_entry_idx ON finance_advanced_lines(entry_id);
CREATE INDEX IF NOT EXISTS finance_advanced_lines_account_idx ON finance_advanced_lines(account_id);

CREATE TABLE IF NOT EXISTS finance_accrual_rules (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  ledger_id bigint NOT NULL,
  name text NOT NULL,
  debit_account_id integer NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  credit_account_id integer NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  frequency text NOT NULL CHECK (frequency IN ('monthly','quarterly')),
  start_date date NOT NULL,
  end_date date,
  next_date date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (ledger_id, org_id) REFERENCES finance_ledgers(id, org_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS finance_accrual_rules_due_idx ON finance_accrual_rules(org_id, active, next_date);

CREATE TABLE IF NOT EXISTS finance_consolidation_runs (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  ledger_code text NOT NULL,
  as_of_date date NOT NULL,
  currency text NOT NULL,
  entity_count integer NOT NULL,
  total_debit numeric(18,2) NOT NULL,
  total_credit numeric(18,2) NOT NULL,
  unresolved_intercompany integer NOT NULL,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finance_consolidation_runs_org_idx ON finance_consolidation_runs(org_id, as_of_date DESC);
CREATE TABLE IF NOT EXISTS finance_consolidation_lines (
  id bigserial PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES finance_consolidation_runs(id) ON DELETE RESTRICT,
  account_code text NOT NULL,
  account_name text NOT NULL,
  account_type text NOT NULL,
  debit numeric(18,2) NOT NULL,
  credit numeric(18,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS finance_consolidation_lines_run_idx ON finance_consolidation_lines(run_id);

-- Posted entries and lines are immutable. Corrections use reversal entries.
CREATE OR REPLACE FUNCTION finance_advanced_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE parent_status text;
DECLARE parent_id bigint;
BEGIN
  IF TG_TABLE_NAME = 'finance_advanced_entries' THEN
    IF OLD.status = 'posted' THEN RAISE EXCEPTION 'Posted financial entries are immutable'; END IF;
  ELSE
    IF TG_OP = 'UPDATE' THEN
      IF NEW.entry_id <> OLD.entry_id THEN RAISE EXCEPTION 'Financial lines cannot change parent entries'; END IF;
    END IF;
    IF TG_OP = 'INSERT' THEN parent_id := NEW.entry_id; ELSE parent_id := OLD.entry_id; END IF;
    SELECT status INTO parent_status FROM finance_advanced_entries
      WHERE id = parent_id;
    IF parent_status <> 'draft' THEN RAISE EXCEPTION 'Approved or posted financial lines are immutable'; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$guard$;
DO $setup$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'finance_advanced_entry_immutable_trg') THEN
    CREATE TRIGGER finance_advanced_entry_immutable_trg BEFORE UPDATE OR DELETE ON finance_advanced_entries
      FOR EACH ROW EXECUTE FUNCTION finance_advanced_immutable_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'finance_advanced_line_immutable_trg') THEN
    CREATE TRIGGER finance_advanced_line_immutable_trg BEFORE INSERT OR UPDATE OR DELETE ON finance_advanced_lines
      FOR EACH ROW EXECUTE FUNCTION finance_advanced_immutable_guard();
  END IF;
END
$setup$;
`);
}

