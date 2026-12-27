// Generated from scripts/setup-advanced-ap-ar.sql. Keep startup SQL in sync.
import { pool } from "@workspace/db";
export async function ensureAdvancedApArSchema(): Promise<void> {
  await pool.query(`-- Additive AP/AR controls. No existing subledger rows are changed.
CREATE TABLE IF NOT EXISTS finance_subledger_rules (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  source_type text NOT NULL CHECK (source_type IN ('ar_invoice','ar_payment','ap_bill','ap_payment')),
  ledger_id bigint NOT NULL,
  control_account_id integer NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  offset_account_id integer NOT NULL REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  tax_account_id integer REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  active boolean NOT NULL DEFAULT true,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id,source_type),
  FOREIGN KEY (ledger_id,org_id) REFERENCES finance_ledgers(id,org_id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS finance_subledger_postings (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  source_type text NOT NULL CHECK (source_type IN ('ar_invoice','ar_payment','ap_bill','ap_payment')),
  source_id integer NOT NULL,
  entry_id bigint NOT NULL UNIQUE REFERENCES finance_advanced_entries(id) ON DELETE RESTRICT,
  source_total numeric(18,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id,source_type,source_id)
);
CREATE INDEX IF NOT EXISTS finance_subledger_postings_org_idx ON finance_subledger_postings(org_id,source_type);

CREATE TABLE IF NOT EXISTS finance_payment_proposals (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  payment_date date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','executed','rejected')),
  total_amount numeric(18,2) NOT NULL DEFAULT 0,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  approved_by integer REFERENCES users(id) ON DELETE SET NULL,
  executed_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  executed_at timestamptz
);
CREATE TABLE IF NOT EXISTS finance_payment_proposal_lines (
  id bigserial PRIMARY KEY,
  proposal_id bigint NOT NULL REFERENCES finance_payment_proposals(id) ON DELETE RESTRICT,
  bill_id integer NOT NULL REFERENCES ap_bills(id) ON DELETE RESTRICT,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  payment_id integer UNIQUE REFERENCES ap_payments(id) ON DELETE RESTRICT,
  UNIQUE (proposal_id,bill_id)
);
CREATE INDEX IF NOT EXISTS finance_payment_proposals_org_idx ON finance_payment_proposals(org_id,status);

CREATE TABLE IF NOT EXISTS finance_dunning_notices (
  id bigserial PRIMARY KEY,
  org_id integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  invoice_id integer NOT NULL REFERENCES ar_invoices(id) ON DELETE RESTRICT,
  level integer NOT NULL CHECK (level BETWEEN 1 AND 3),
  as_of_date date NOT NULL,
  amount_due numeric(18,2) NOT NULL CHECK (amount_due > 0),
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','sent','cancelled')),
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  sent_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (org_id,invoice_id,level,as_of_date)
);
CREATE INDEX IF NOT EXISTS finance_dunning_org_idx ON finance_dunning_notices(org_id,as_of_date DESC);

CREATE OR REPLACE FUNCTION finance_subledger_duplicate_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE document_number text;
DECLARE duplicate_id integer;
BEGIN
  IF TG_TABLE_NAME='ap_bills' THEN document_number := NEW.bill_number;
  ELSE document_number := NEW.invoice_number; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME),hashtext(NEW.org_id::text||':'||document_number));
  IF TG_TABLE_NAME='ap_bills' THEN
    SELECT id INTO duplicate_id FROM ap_bills WHERE org_id=NEW.org_id AND bill_number=document_number LIMIT 1;
  ELSE
    SELECT id INTO duplicate_id FROM ar_invoices WHERE org_id=NEW.org_id AND invoice_number=document_number LIMIT 1;
  END IF;
  IF duplicate_id IS NOT NULL THEN RAISE EXCEPTION 'Document number already exists in company'; END IF;
  RETURN NEW;
END;
$guard$;

-- A zero credit limit retains the existing unlimited-credit behavior. Positive
-- limits are enforced only when a new invoice is issued or a draft is issued.
CREATE OR REPLACE FUNCTION finance_ar_credit_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE limit_value numeric(18,2);
DECLARE customer_status text;
DECLARE exposure numeric(18,2);
DECLARE should_check boolean;
BEGIN
  IF TG_OP='INSERT' THEN
    should_check := NEW.status NOT IN ('draft','void');
  ELSE
    should_check := NEW.status NOT IN ('draft','void') AND OLD.status='draft';
  END IF;
  IF should_check THEN
    SELECT credit_limit,status INTO limit_value,customer_status FROM ar_customers
      WHERE id=NEW.customer_id AND org_id=NEW.org_id FOR UPDATE;
    IF customer_status <> 'active' THEN RAISE EXCEPTION 'Customer is not active'; END IF;
    IF limit_value > 0 THEN
      SELECT coalesce(sum(greatest(total_amount-amount_paid,0)),0) INTO exposure
        FROM ar_invoices WHERE org_id=NEW.org_id AND customer_id=NEW.customer_id
          AND status NOT IN ('draft','void','paid') AND id IS DISTINCT FROM NEW.id;
      IF exposure+NEW.total_amount-NEW.amount_paid > limit_value THEN
        RAISE EXCEPTION 'Customer credit limit exceeded';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;

-- Only records explicitly linked to a posted journal are protected. Payment
-- settlement fields on an invoice/bill may still change as cash is allocated.
CREATE OR REPLACE FUNCTION finance_subledger_source_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE kind text;
BEGIN
  kind := CASE TG_TABLE_NAME
    WHEN 'ar_invoices' THEN 'ar_invoice'
    WHEN 'ar_payments' THEN 'ar_payment'
    WHEN 'ap_bills' THEN 'ap_bill'
    WHEN 'ap_payments' THEN 'ap_payment'
  END;
  IF EXISTS (SELECT 1 FROM finance_subledger_postings p WHERE p.org_id=OLD.org_id AND p.source_type=kind AND p.source_id=OLD.id) THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Posted subledger source cannot be deleted'; END IF;
    IF kind = 'ar_invoice' AND
      (NEW.customer_id,NEW.invoice_number,NEW.issue_date,NEW.subtotal,NEW.discount_amount,NEW.tax_amount,NEW.total_amount)
      IS DISTINCT FROM
      (OLD.customer_id,OLD.invoice_number,OLD.issue_date,OLD.subtotal,OLD.discount_amount,OLD.tax_amount,OLD.total_amount)
      THEN RAISE EXCEPTION 'Posted invoice accounting fields are immutable';
    ELSIF kind = 'ap_bill' AND
      (NEW.vendor_id,NEW.bill_number,NEW.issue_date,NEW.subtotal,NEW.tax_amount,NEW.total_amount)
      IS DISTINCT FROM
      (OLD.vendor_id,OLD.bill_number,OLD.issue_date,OLD.subtotal,OLD.tax_amount,OLD.total_amount)
      THEN RAISE EXCEPTION 'Posted bill accounting fields are immutable';
    ELSIF kind IN ('ar_payment','ap_payment') AND NEW IS DISTINCT FROM OLD
      THEN RAISE EXCEPTION 'Posted payment is immutable';
    END IF;
    IF kind IN ('ar_invoice','ap_bill') THEN
      IF NEW.status='void' AND NOT EXISTS (
        SELECT 1 FROM finance_subledger_postings p JOIN finance_advanced_entries r
          ON r.reversal_of=p.entry_id AND r.status='posted'
        WHERE p.org_id=OLD.org_id AND p.source_type=kind AND p.source_id=OLD.id
      ) THEN
        RAISE EXCEPTION 'Posted source requires a posted journal reversal before voiding';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE OR REPLACE FUNCTION finance_subledger_line_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE parent_id integer;
DECLARE parent_org integer;
DECLARE kind text;
BEGIN
  kind := CASE TG_TABLE_NAME WHEN 'ar_invoice_lines' THEN 'ar_invoice' ELSE 'ap_bill' END;
  parent_id := CASE WHEN kind='ar_invoice' THEN
    CASE WHEN TG_OP='INSERT' THEN NEW.invoice_id ELSE OLD.invoice_id END
    ELSE CASE WHEN TG_OP='INSERT' THEN NEW.bill_id ELSE OLD.bill_id END END;
  IF kind='ar_invoice' THEN
    SELECT org_id INTO parent_org FROM ar_invoices WHERE id=parent_id;
  ELSE
    SELECT org_id INTO parent_org FROM ap_bills WHERE id=parent_id;
  END IF;
  IF EXISTS (SELECT 1 FROM finance_subledger_postings WHERE org_id=parent_org AND source_type=kind AND source_id=parent_id) THEN
    RAISE EXCEPTION 'Posted subledger lines are immutable';
  END IF;
  IF TG_OP='UPDATE' AND
    ((kind='ar_invoice' AND NEW.invoice_id<>OLD.invoice_id) OR
     (kind='ap_bill' AND NEW.bill_id<>OLD.bill_id)) THEN
    RAISE EXCEPTION 'Subledger line cannot change parent';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$guard$;
DO $setup$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ap_bill_duplicate_trg') THEN
    CREATE TRIGGER finance_ap_bill_duplicate_trg BEFORE INSERT ON ap_bills
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_duplicate_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ar_invoice_duplicate_trg') THEN
    CREATE TRIGGER finance_ar_invoice_duplicate_trg BEFORE INSERT ON ar_invoices
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_duplicate_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ar_credit_trg') THEN
    CREATE TRIGGER finance_ar_credit_trg BEFORE INSERT OR UPDATE ON ar_invoices
      FOR EACH ROW EXECUTE FUNCTION finance_ar_credit_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ar_invoice_source_trg') THEN
    CREATE TRIGGER finance_ar_invoice_source_trg BEFORE UPDATE OR DELETE ON ar_invoices
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_source_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ar_payment_source_trg') THEN
    CREATE TRIGGER finance_ar_payment_source_trg BEFORE UPDATE OR DELETE ON ar_payments
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_source_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ap_bill_source_trg') THEN
    CREATE TRIGGER finance_ap_bill_source_trg BEFORE UPDATE OR DELETE ON ap_bills
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_source_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ap_payment_source_trg') THEN
    CREATE TRIGGER finance_ap_payment_source_trg BEFORE UPDATE OR DELETE ON ap_payments
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_source_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ar_invoice_line_trg') THEN
    CREATE TRIGGER finance_ar_invoice_line_trg BEFORE INSERT OR UPDATE OR DELETE ON ar_invoice_lines
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_line_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='finance_ap_bill_line_trg') THEN
    CREATE TRIGGER finance_ap_bill_line_trg BEFORE INSERT OR UPDATE OR DELETE ON ap_bill_lines
      FOR EACH ROW EXECUTE FUNCTION finance_subledger_line_guard();
  END IF;
END
$setup$;`);
}
