import { Router } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { requirePermission } from "../middlewares/requirePermission";
import { cents, formatCents } from "../lib/accountingMath";
import { extractInvoiceText } from "../lib/invoiceText";

type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>; release: () => void };
const router = Router();
router.use(requireAuth);
const positiveId = z.coerce.number().int().positive();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.string().regex(/^\d+(?:\.\d{1,2})?$/);
const source = z.enum(["ar_invoice", "ar_payment", "ap_bill", "ap_payment"]);
const ruleInput = z.object({ sourceType: source, ledgerId: positiveId, controlAccountId: positiveId, offsetAccountId: positiveId, taxAccountId: positiveId.nullable().optional(), active: z.boolean().default(true) });
class Failure extends Error { constructor(public status: number, message: string) { super(message); } }
const org = (req: AuthRequest) => { if (!req.user?.orgId) throw new Failure(403, "Select a company first"); return req.user.orgId; };
function respond(res: any, error: unknown) {
  if (error instanceof z.ZodError) return res.status(422).json({ success: false, error: "Invalid request", details: error.issues });
  if (error instanceof Failure) return res.status(error.status).json({ success: false, error: error.message });
  console.error(error);
  return res.status(500).json({ success: false, error: "AP/AR operation failed" });
}
async function tx<T>(work: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("BEGIN"); const value = await work(c); await c.query("COMMIT"); return value; }
  catch (error) { await c.query("ROLLBACK"); throw error; }
  finally { c.release(); }
}
async function audit(c: Client, req: AuthRequest, action: string, entity: string, id: number, detail: string) {
  await c.query("INSERT INTO audit_logs (org_id,user_id,user_email,user_name,module,action,entity_type,entity_id,description) VALUES ($1,$2,$3,$4,'finance',$5,$6,$7,$8)",
    [org(req), req.user!.userId, req.user!.email, req.user!.email, action, entity, id, detail]);
}
const sourceTable = { ar_invoice: "ar_invoices", ar_payment: "ar_payments", ap_bill: "ap_bills", ap_payment: "ap_payments" } as const;
function sourceAmount(kind: z.infer<typeof source>, row: any) { return kind.endsWith("payment") ? row.amount : row.total_amount; }
function sourceDate(kind: z.infer<typeof source>, row: any) { return kind.endsWith("payment") ? row.payment_date : row.issue_date; }
async function createPosting(c: Client, req: AuthRequest, kind: z.infer<typeof source>, sourceId: number) {
  const orgId = org(req);
  const { rows: [existing] } = await c.query("SELECT p.*,e.status FROM finance_subledger_postings p JOIN finance_advanced_entries e ON e.id=p.entry_id WHERE p.org_id=$1 AND p.source_type=$2 AND p.source_id=$3", [orgId, kind, sourceId]);
  if (existing) return existing;
  const { rows: [row] } = await c.query(`SELECT * FROM ${sourceTable[kind]} WHERE id=$1 AND org_id=$2 FOR UPDATE`, [sourceId, orgId]);
  if (!row) throw new Failure(404, "Source transaction not found");
  const { rows: [linkedAfterLock] } = await c.query("SELECT p.*,e.status FROM finance_subledger_postings p JOIN finance_advanced_entries e ON e.id=p.entry_id WHERE p.org_id=$1 AND p.source_type=$2 AND p.source_id=$3", [orgId, kind, sourceId]);
  if (linkedAfterLock) return linkedAfterLock;
  if (row.status === "draft" || row.status === "void") throw new Failure(409, "Only active issued transactions can be posted");
  const value = cents(sourceAmount(kind, row));
  if (value <= 0n) throw new Failure(422, "Source amount must be positive");
  if (kind === "ar_invoice" || kind === "ap_bill") {
    const lineTable = kind === "ar_invoice" ? "ar_invoice_lines" : "ap_bill_lines";
    const foreignKey = kind === "ar_invoice" ? "invoice_id" : "bill_id";
    const numberColumn = kind === "ar_invoice" ? "invoice_number" : "bill_number";
    const { rows: lines } = await c.query(`SELECT amount FROM ${lineTable} WHERE ${foreignKey}=$1`, [sourceId]);
    if (!lines.length) throw new Failure(422, "Document has no lines");
    const net = lines.reduce((sum: bigint, line: any) => sum + cents(line.amount), 0n);
    const calculated = kind === "ar_invoice" ? net - cents(row.discount_amount) + cents(row.tax_amount) : net + cents(row.tax_amount);
    if (calculated !== value) throw new Failure(422, "Document lines and header total do not agree");
    const { rows: [duplicates] } = await c.query(`SELECT count(*)::int AS count FROM ${sourceTable[kind]} WHERE org_id=$1 AND ${numberColumn}=$2`, [orgId, row[numberColumn]]);
    if (duplicates.count > 1) throw new Failure(409, "Duplicate document number requires review");
  }
  const { rows: [rule] } = await c.query("SELECT r.*,l.currency,l.requires_approval FROM finance_subledger_rules r JOIN finance_ledgers l ON l.id=r.ledger_id AND l.org_id=r.org_id WHERE r.org_id=$1 AND r.source_type=$2 AND r.active=true AND l.active=true FOR SHARE OF r,l", [orgId, kind]);
  if (!rule) throw new Failure(409, "Configure an active subledger posting rule first");
  const partyTable = kind.startsWith("ar") ? "ar_customers" : "ap_vendors";
  const partyId = kind.startsWith("ar") ? row.customer_id : row.vendor_id;
  const { rows: [party] } = await c.query(`SELECT currency FROM ${partyTable} WHERE id=$1 AND org_id=$2`, [partyId, orgId]);
  if (!party || party.currency !== rule.currency) throw new Failure(409, "Party currency must equal ledger currency until an approved FX rate is supplied");
  const postingDate = sourceDate(kind, row);
  const { rows: [period] } = await c.query("SELECT status FROM financial_periods WHERE org_id=$1 AND start_date<=$2::date AND end_date>=$2::date ORDER BY id DESC LIMIT 1 FOR SHARE", [orgId, postingDate]);
  if (period && period.status !== "open") throw new Failure(409, "Financial period is closed");
  const accountIds = [rule.control_account_id, rule.offset_account_id, ...(rule.tax_account_id ? [rule.tax_account_id] : [])];
  if (new Set(accountIds).size !== accountIds.length) throw new Failure(422, "Posting accounts must be distinct");
  const { rows: accounts } = await c.query("SELECT id,type FROM chart_of_accounts WHERE id=ANY($1::integer[]) AND (org_id=$2 OR org_id IS NULL) AND status='active'", [accountIds, orgId]);
  if (accounts.length !== accountIds.length) throw new Failure(422, "Posting accounts must be active and company accessible");
  const accountType = (accountId: number) => accounts.find(x => x.id === accountId)?.type;
  const isInvoice = kind.endsWith("invoice") || kind === "ap_bill";
  if (accountType(rule.control_account_id) !== (kind.startsWith("ar") ? "Asset" : "Liability")) throw new Failure(422, "Control account type does not match subledger");
  if (!isInvoice && accountType(rule.offset_account_id) !== "Asset") throw new Failure(422, "Payment offset must be an asset account");
  if (kind === "ar_invoice" && accountType(rule.offset_account_id) !== "Income") throw new Failure(422, "Invoice offset must be an income account");
  if (kind === "ap_bill" && !["Expense", "Asset"].includes(accountType(rule.offset_account_id))) throw new Failure(422, "Bill offset must be an expense or asset account");
  if (rule.tax_account_id && accountType(rule.tax_account_id) !== (kind.startsWith("ar") ? "Liability" : "Asset")) throw new Failure(422, "Tax account type does not match subledger");
  let lines: { accountId: number; debit: bigint; credit: bigint }[];
  if (kind === "ar_invoice") {
    const tax = cents(row.tax_amount);
    const net = cents(row.subtotal) - cents(row.discount_amount);
    if (net < 0n || net + tax !== value) throw new Failure(422, "Invoice components do not balance");
    if (tax > 0n && !rule.tax_account_id) throw new Failure(409, "Tax account is required for taxed invoices");
    lines = [{ accountId: rule.control_account_id, debit: value, credit: 0n }, { accountId: rule.offset_account_id, debit: 0n, credit: net }];
    if (tax > 0n) lines.push({ accountId: rule.tax_account_id, debit: 0n, credit: tax });
  } else if (kind === "ap_bill") {
    const tax = cents(row.tax_amount);
    const net = cents(row.subtotal);
    if (net + tax !== value) throw new Failure(422, "Bill components do not balance");
    if (tax > 0n && !rule.tax_account_id) throw new Failure(409, "Tax account is required for taxed bills");
    lines = [{ accountId: rule.offset_account_id, debit: net, credit: 0n }, { accountId: rule.control_account_id, debit: 0n, credit: value }];
    if (tax > 0n) lines.push({ accountId: rule.tax_account_id, debit: tax, credit: 0n });
  } else if (kind === "ar_payment") {
    lines = [{ accountId: rule.offset_account_id, debit: value, credit: 0n }, { accountId: rule.control_account_id, debit: 0n, credit: value }];
  } else {
    lines = [{ accountId: rule.control_account_id, debit: value, credit: 0n }, { accountId: rule.offset_account_id, debit: 0n, credit: value }];
  }
  lines = lines.filter(x => x.debit > 0n || x.credit > 0n);
  const { rows: [entry] } = await c.query("INSERT INTO finance_advanced_entries (org_id,ledger_id,entry_date,reference,memo,source_type,source_id,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [orgId, rule.ledger_id, postingDate, row.invoice_number ?? row.bill_number ?? row.reference ?? String(sourceId), `${kind.replace('_',' ')} ${sourceId}`, kind, String(sourceId), req.user!.userId]);
  for (const line of lines) await c.query("INSERT INTO finance_advanced_lines (entry_id,account_id,debit,credit,currency,transaction_amount,exchange_rate,description) VALUES ($1,$2,$3,$4,$5,$6,1,$7)",
    [entry.id, line.accountId, formatCents(line.debit), formatCents(line.credit), rule.currency, formatCents(line.debit || line.credit), `${kind} ${sourceId}`]);
  if (!rule.requires_approval) await c.query("UPDATE finance_advanced_entries SET status='posted',posted_by=$2,posted_at=now() WHERE id=$1", [entry.id, req.user!.userId]);
  const { rows: [link] } = await c.query("INSERT INTO finance_subledger_postings (org_id,source_type,source_id,entry_id,source_total) VALUES ($1,$2,$3,$4,$5) RETURNING *", [orgId, kind, sourceId, entry.id, formatCents(value)]);
  await audit(c, req, "create", "subledger_posting", Number(link.id), `${kind}:${sourceId} journal:${entry.id}`);
  return { ...link, status: entry.status };
}

router.get("/rules", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try { res.json({ success: true, data: (await pool.query("SELECT r.*,l.code AS ledger_code FROM finance_subledger_rules r JOIN finance_ledgers l ON l.id=r.ledger_id WHERE r.org_id=$1 ORDER BY r.source_type", [org(req)])).rows }); }
  catch (e) { respond(res, e); }
});
router.put("/rules", requirePermission("finance", "edit"), async (req: AuthRequest, res) => {
  try {
    const input = ruleInput.parse(req.body);
    const data = await tx(async c => {
      const { rows: [ledger] } = await c.query("SELECT id FROM finance_ledgers WHERE id=$1 AND org_id=$2 AND active=true", [input.ledgerId, org(req)]);
      if (!ledger) throw new Failure(422, "Ledger not found");
      const ids = [input.controlAccountId, input.offsetAccountId, ...(input.taxAccountId ? [input.taxAccountId] : [])];
      if (new Set(ids).size !== ids.length) throw new Failure(422, "Posting accounts must be distinct");
      const { rows } = await c.query("SELECT id FROM chart_of_accounts WHERE id=ANY($1::integer[]) AND (org_id=$2 OR org_id IS NULL) AND status='active'", [ids, org(req)]);
      if (rows.length !== ids.length) throw new Failure(422, "Accounts must be active and company accessible");
      const { rows: [rule] } = await c.query("INSERT INTO finance_subledger_rules (org_id,source_type,ledger_id,control_account_id,offset_account_id,tax_account_id,active,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (org_id,source_type) DO UPDATE SET ledger_id=EXCLUDED.ledger_id,control_account_id=EXCLUDED.control_account_id,offset_account_id=EXCLUDED.offset_account_id,tax_account_id=EXCLUDED.tax_account_id,active=EXCLUDED.active,updated_at=now() RETURNING *", [org(req), input.sourceType, input.ledgerId, input.controlAccountId, input.offsetAccountId, input.taxAccountId ?? null, input.active, req.user!.userId]);
      await audit(c, req, "edit", "subledger_rule", Number(rule.id), input.sourceType);
      return rule;
    });
    res.json({ success: true, data });
  } catch (e) { respond(res, e); }
});
router.post("/post/:type/:id", requirePermission("finance", "edit"), async (req: AuthRequest, res) => {
  try { const kind = source.parse(req.params.type); const sourceId = positiveId.parse(req.params.id); const data = await tx(c => createPosting(c, req, kind, sourceId)); res.json({ success: true, data }); }
  catch (e) { respond(res, e); }
});
router.post("/post/:type/:id/cancel", requirePermission("finance", "edit"), async (req: AuthRequest, res) => {
  try {
    const kind = source.parse(req.params.type);
    const sourceId = positiveId.parse(req.params.id);
    await tx(async c => {
      const { rows: [sourceRow] } = await c.query(`SELECT id FROM ${sourceTable[kind]} WHERE id=$1 AND org_id=$2 FOR UPDATE`, [sourceId, org(req)]);
      if (!sourceRow) throw new Failure(404, "Source transaction not found");
      const { rows: [link] } = await c.query("SELECT p.id,p.entry_id,e.status FROM finance_subledger_postings p JOIN finance_advanced_entries e ON e.id=p.entry_id WHERE p.org_id=$1 AND p.source_type=$2 AND p.source_id=$3 FOR UPDATE OF p,e", [org(req), kind, sourceId]);
      if (!link) throw new Failure(404, "Posting link not found");
      if (link.status !== "draft") throw new Failure(409, "Only draft postings can be cancelled");
      await c.query("DELETE FROM finance_subledger_postings WHERE id=$1", [link.id]);
      await c.query("DELETE FROM finance_advanced_lines WHERE entry_id=$1", [link.entry_id]);
      await c.query("DELETE FROM finance_advanced_entries WHERE id=$1", [link.entry_id]);
      await audit(c, req, "cancel", "subledger_posting", Number(link.id), `${kind}:${sourceId} draft cancelled`);
    });
    res.json({ success: true, data: { sourceType: kind, sourceId } });
  } catch (e) { respond(res, e); }
});

router.post("/invoice-intake/preview", requirePermission("Accounts Payable", "view"), async (req: AuthRequest, res) => {
  try {
    const text = z.string().min(20).max(30000).parse(req.body?.text);
    const vendorId = positiveId.parse(req.body?.vendorId);
    const { rows: [vendor] } = await pool.query("SELECT id,name,status FROM ap_vendors WHERE id=$1 AND org_id=$2", [vendorId, org(req)]);
    if (!vendor) throw new Failure(404, "Vendor not found");
    const extracted = extractInvoiceText(text);
    const issues = [...extracted.issues];
    if (vendor.status !== "active") issues.push("Vendor is not active");
    if (extracted.billNumber) {
      const { rows: [dup] } = await pool.query("SELECT id FROM ap_bills WHERE org_id=$1 AND bill_number=$2 LIMIT 1", [org(req), extracted.billNumber]);
      if (dup) issues.push(`Document number already exists as bill ${dup.id}`);
    }
    res.json({ success: true, data: { ...extracted, vendorId, vendorName: vendor.name, issues, valid: issues.length === 0 } });
  } catch (e) { respond(res, e); }
});
router.post("/invoice-intake/create-draft", requirePermission("Accounts Payable", "create"), async (req: AuthRequest, res) => {
  try {
    const input = z.object({ vendorId: positiveId, text: z.string().min(20).max(30000) }).parse(req.body);
    const extracted = extractInvoiceText(input.text);
    if (!extracted.valid || !extracted.billNumber || !extracted.issueDate || !extracted.dueDate || !extracted.subtotal || !extracted.totalAmount) throw new Failure(422, "Extracted fields require review before creating a draft");
    const data = await tx(async c => {
      await c.query("SELECT pg_advisory_xact_lock($1,$2)", [org(req), 22041]);
      const { rows: [vendor] } = await c.query("SELECT id,status FROM ap_vendors WHERE id=$1 AND org_id=$2 FOR SHARE", [input.vendorId, org(req)]);
      if (!vendor || vendor.status !== "active") throw new Failure(409, "Vendor is not active in this company");
      const { rows: [dup] } = await c.query("SELECT id FROM ap_bills WHERE org_id=$1 AND bill_number=$2 LIMIT 1", [org(req), extracted.billNumber]);
      if (dup) throw new Failure(409, "Bill number already exists");
      const { rows: [bill] } = await c.query("INSERT INTO ap_bills (org_id,vendor_id,bill_number,issue_date,due_date,status,subtotal,tax_amount,total_amount,amount_paid,notes,created_by) VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8,0,'Imported from digital invoice text; review line items before issue',$9) RETURNING *", [org(req), input.vendorId, extracted.billNumber, extracted.issueDate, extracted.dueDate, extracted.subtotal, extracted.taxAmount, extracted.totalAmount, req.user!.userId]);
      await c.query("INSERT INTO ap_bill_lines (bill_id,description,quantity,unit_price,amount,sequence) VALUES ($1,'Unitemized digital invoice; review before issue',1,$2,$2,0)", [bill.id, extracted.subtotal]);
      await audit(c, req, "create", "ap_bill", bill.id, `Digital invoice intake ${extracted.billNumber}`);
      return bill;
    });
    res.status(201).json({ success: true, data });
  } catch (e) { respond(res, e); }
});

// A live queue exposes legacy transactions that still need accounting review.
router.get("/posting-queue", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const rows = await Promise.all((["ar_invoice", "ar_payment", "ap_bill", "ap_payment"] as const).map(async kind => {
      const table = sourceTable[kind];
      const amountColumn = kind.endsWith("payment") ? "amount" : "total_amount";
      const numberColumn = kind === "ar_invoice" ? "invoice_number" : kind === "ap_bill" ? "bill_number" : "reference";
      const statusClause = kind.endsWith("payment") ? "" : "AND s.status NOT IN ('draft','void')";
      const result = await pool.query(`SELECT s.id,s.${numberColumn} AS reference,s.${amountColumn} AS amount,p.entry_id,e.status AS journal_status FROM ${table} s LEFT JOIN finance_subledger_postings p ON p.org_id=s.org_id AND p.source_type=$2 AND p.source_id=s.id LEFT JOIN finance_advanced_entries e ON e.id=p.entry_id WHERE s.org_id=$1 ${statusClause} ORDER BY s.id DESC LIMIT 200`, [org(req), kind]);
      return result.rows.map(row => ({ ...row, source_type: kind }));
    }));
    res.json({ success: true, data: rows.flat() });
  } catch (e) { respond(res, e); }
});

router.get("/invoice-check/:type/:id", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const kind = z.enum(["ar_invoice", "ap_bill"]).parse(req.params.type);
    const sourceId = positiveId.parse(req.params.id);
    const table = sourceTable[kind];
    const lineTable = kind === "ar_invoice" ? "ar_invoice_lines" : "ap_bill_lines";
    const foreignKey = kind === "ar_invoice" ? "invoice_id" : "bill_id";
    const numberColumn = kind === "ar_invoice" ? "invoice_number" : "bill_number";
    const { rows: [header] } = await pool.query(`SELECT * FROM ${table} WHERE id=$1 AND org_id=$2`, [sourceId, org(req)]);
    if (!header) throw new Failure(404, "Invoice or bill not found");
    const { rows: lines } = await pool.query(`SELECT * FROM ${lineTable} WHERE ${foreignKey}=$1 ORDER BY sequence,id`, [sourceId]);
    const { rows: [duplicate] } = await pool.query(`SELECT count(*)::int AS count FROM ${table} WHERE org_id=$1 AND ${numberColumn}=$2`, [org(req), header[numberColumn]]);
    const calculated = lines.reduce((sum: bigint, line: any) => sum + cents(line.amount), 0n);
    const expected = kind === "ar_invoice" ? calculated - cents(header.discount_amount) + cents(header.tax_amount) : calculated + cents(header.tax_amount);
    const issues = [
      ...(lines.length ? [] : ["No invoice lines"]),
      ...(Number(duplicate.count) > 1 ? ["Duplicate document number in company"] : []),
      ...(expected !== cents(header.total_amount) ? ["Header total differs from line, discount and tax totals"] : []),
      ...(header.due_date < header.issue_date ? ["Due date precedes issue date"] : []),
      ...(cents(header.total_amount) <= 0n ? ["Document total must be positive"] : []),
    ];
    res.json({ success: true, data: { sourceType: kind, sourceId, calculatedTotal: formatCents(expected), recordedTotal: header.total_amount, issues, valid: issues.length === 0 } });
  } catch (e) { respond(res, e); }
});

router.get("/risk/:type", async (req: AuthRequest, res, next) => {
  try { const kind = z.enum(["customers", "vendors"]).parse(req.params.type); return requirePermission(kind === "customers" ? "Accounts Receivable" : "Accounts Payable", "view")(req, res, next); }
  catch (e) { respond(res, e); }
}, async (req: AuthRequest, res) => {
  try {
    const customers = req.params.type === "customers";
    const master = customers ? "ar_customers" : "ap_vendors";
    const docs = customers ? "ar_invoices" : "ap_bills";
    const foreign = customers ? "customer_id" : "vendor_id";
    const { rows } = await pool.query(`SELECT m.id,m.name,m.status,${customers ? "m.credit_limit" : "NULL::numeric AS credit_limit"},count(d.id)::int AS document_count,
      coalesce(sum(CASE WHEN d.status NOT IN ('draft','void','paid') THEN greatest(d.total_amount-d.amount_paid,0) ELSE 0 END),0)::text AS exposure,
      coalesce(sum(CASE WHEN d.status NOT IN ('draft','void','paid') AND d.due_date<current_date::text THEN greatest(d.total_amount-d.amount_paid,0) ELSE 0 END),0)::text AS overdue,
      count(d.id) FILTER (WHERE d.status NOT IN ('draft','void','paid') AND d.due_date<current_date::text)::int AS overdue_count
      FROM ${master} m LEFT JOIN ${docs} d ON d.${foreign}=m.id AND d.org_id=m.org_id WHERE m.org_id=$1 GROUP BY m.id ORDER BY m.name LIMIT 500`, [org(req)]);
    const data = rows.map(row => {
      const exposure = cents(row.exposure), overdue = cents(row.overdue);
      const overduePct = exposure > 0n ? Number(overdue * 100n / exposure) : 0;
      const limit = row.credit_limit == null ? null : cents(row.credit_limit);
      const overLimit = limit !== null && limit > 0n && exposure > limit;
      const score = Math.max(0, Math.min(100, 100 - Math.min(60, Math.round(overduePct * .6)) - Math.min(25, row.overdue_count * 5) - (overLimit ? 15 : 0) - (row.status !== "active" ? 25 : 0)));
      return { ...row, score, band: score >= 75 ? "low" : score >= 45 ? "medium" : "high", overLimit, basis: { overduePct, overdueCount: row.overdue_count, status: row.status } };
    });
    res.json({ success: true, data });
  } catch (e) { respond(res, e); }
});

router.get("/collections", requirePermission("Accounts Receivable", "view"), async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`WITH behavior AS (
      SELECT customer_id,coalesce(round(avg(greatest(0, (p.payment_date::date-i.due_date::date)))::numeric),0)::int AS avg_delay_days
      FROM ar_payments p JOIN ar_invoices i ON i.id=p.invoice_id AND i.org_id=p.org_id
      WHERE p.org_id=$1 GROUP BY customer_id)
      SELECT i.id,i.invoice_number,i.customer_id,c.name AS customer_name,i.due_date,
      (i.total_amount-i.amount_paid)::text AS outstanding,coalesce(b.avg_delay_days,0) AS avg_delay_days,
      (greatest(i.due_date::date,current_date)+coalesce(b.avg_delay_days,0))::text AS expected_date
      FROM ar_invoices i JOIN ar_customers c ON c.id=i.customer_id
      LEFT JOIN behavior b ON b.customer_id=i.customer_id
      WHERE i.org_id=$1 AND i.status NOT IN ('draft','void','paid') AND i.total_amount>i.amount_paid
      ORDER BY expected_date,i.id LIMIT 500`, [org(req)]);
    res.json({ success: true, data: rows, method: "Expected date uses actual customer payment delay, or due date when no history exists" });
  } catch (e) { respond(res, e); }
});

router.get("/dunning", requirePermission("Accounts Receivable", "view"), async (req: AuthRequest, res) => {
  try { res.json({ success: true, data: (await pool.query("SELECT n.*,i.invoice_number,c.name AS customer_name,c.email FROM finance_dunning_notices n JOIN ar_invoices i ON i.id=n.invoice_id JOIN ar_customers c ON c.id=i.customer_id WHERE n.org_id=$1 ORDER BY n.id DESC LIMIT 300", [org(req)])).rows }); }
  catch (e) { respond(res, e); }
});
router.post("/dunning/run", requirePermission("Accounts Receivable", "edit"), async (req: AuthRequest, res) => {
  try {
    const asOf = date.parse(req.body?.asOf ?? new Date().toISOString().slice(0,10));
    const data = await tx(async c => {
      const { rows } = await c.query(`INSERT INTO finance_dunning_notices (org_id,invoice_id,level,as_of_date,amount_due,created_by)
        SELECT i.org_id,i.id,CASE WHEN ($2::date-i.due_date::date)>=30 THEN 3 WHEN ($2::date-i.due_date::date)>=14 THEN 2 ELSE 1 END,$2::date,i.total_amount-i.amount_paid,$3
        FROM ar_invoices i WHERE i.org_id=$1 AND i.status NOT IN ('draft','void','paid') AND i.due_date::date<$2::date AND i.total_amount>i.amount_paid
        ON CONFLICT (org_id,invoice_id,level,as_of_date) DO NOTHING RETURNING *`, [org(req), asOf, req.user!.userId]);
      for (const row of rows) await audit(c, req, "create", "dunning_notice", Number(row.id), `Invoice ${row.invoice_id}, level ${row.level}`);
      return rows;
    });
    res.json({ success: true, data });
  } catch (e) { respond(res, e); }
});

router.get("/payment-proposals", requirePermission("Accounts Payable", "view"), async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`SELECT p.*,coalesce(json_agg(json_build_object('billId',x.bill_id,'amount',x.amount,'paymentId',x.payment_id)) FILTER (WHERE x.id IS NOT NULL),'[]') AS lines
      FROM finance_payment_proposals p LEFT JOIN finance_payment_proposal_lines x ON x.proposal_id=p.id WHERE p.org_id=$1 GROUP BY p.id ORDER BY p.id DESC LIMIT 100`, [org(req)]);
    res.json({ success: true, data: rows });
  } catch (e) { respond(res, e); }
});
router.get("/payment-proposals/suggestions", requirePermission("Accounts Payable", "view"), async (req: AuthRequest, res) => {
  try {
    const asOf = date.parse(req.query.asOf ?? new Date().toISOString().slice(0,10));
    const { rows } = await pool.query(`SELECT b.id,b.bill_number,b.due_date,v.name AS vendor_name,
      (b.total_amount-b.amount_paid)::text AS outstanding
      FROM ap_bills b JOIN ap_vendors v ON v.id=b.vendor_id AND v.org_id=b.org_id
      WHERE b.org_id=$1 AND b.status NOT IN ('draft','void','paid') AND b.total_amount>b.amount_paid
        AND b.due_date::date<=$2::date AND v.status='active'
        AND NOT EXISTS (SELECT 1 FROM finance_payment_proposal_lines x JOIN finance_payment_proposals p ON p.id=x.proposal_id
          WHERE x.bill_id=b.id AND p.org_id=b.org_id AND p.status IN ('draft','approved'))
      ORDER BY b.due_date,b.id LIMIT 100`, [org(req), asOf]);
    res.json({ success: true, data: rows });
  } catch (e) { respond(res, e); }
});
router.post("/payment-proposals", requirePermission("Accounts Payable", "create"), async (req: AuthRequest, res) => {
  try {
    const paymentDate = date.parse(req.body?.paymentDate);
    const billIds = z.array(positiveId).min(1).max(100).parse(req.body?.billIds);
    if (new Set(billIds).size !== billIds.length) throw new Failure(422, "Duplicate bill IDs");
    const data = await tx(async c => {
      const { rows: bills } = await c.query("SELECT b.*,v.status AS vendor_status FROM ap_bills b JOIN ap_vendors v ON v.id=b.vendor_id AND v.org_id=b.org_id WHERE b.org_id=$1 AND b.id=ANY($2::integer[]) ORDER BY b.id FOR UPDATE OF b", [org(req), billIds]);
      if (bills.length !== billIds.length) throw new Failure(422, "One or more bills are outside this company");
      const { rows: openLines } = await c.query("SELECT x.bill_id FROM finance_payment_proposal_lines x JOIN finance_payment_proposals p ON p.id=x.proposal_id WHERE p.org_id=$1 AND x.bill_id=ANY($2::integer[]) AND p.status IN ('draft','approved')", [org(req), billIds]);
      if (openLines.length) throw new Failure(409, `Bill ${openLines[0].bill_id} already has an open proposal`);
      for (const bill of bills) if (bill.vendor_status !== "active" || ["draft","void","paid"].includes(bill.status) || cents(bill.total_amount) <= cents(bill.amount_paid)) throw new Failure(409, `Bill ${bill.id} cannot be proposed`);
      const total = bills.reduce((sum: bigint, bill: any) => sum + cents(bill.total_amount) - cents(bill.amount_paid), 0n);
      const { rows: [proposal] } = await c.query("INSERT INTO finance_payment_proposals (org_id,payment_date,total_amount,created_by) VALUES ($1,$2,$3,$4) RETURNING *", [org(req), paymentDate, formatCents(total), req.user!.userId]);
      for (const bill of bills) await c.query("INSERT INTO finance_payment_proposal_lines (proposal_id,bill_id,amount) VALUES ($1,$2,$3)", [proposal.id, bill.id, formatCents(cents(bill.total_amount)-cents(bill.amount_paid))]);
      await audit(c, req, "create", "payment_proposal", Number(proposal.id), `Total ${formatCents(total)}`);
      return proposal;
    });
    res.status(201).json({ success: true, data });
  } catch (e) { respond(res, e); }
});
router.post("/payment-proposals/:id/approve", requirePermission("Accounts Payable", "edit"), async (req: AuthRequest, res) => {
  try {
    const data = await tx(async c => {
      const id = positiveId.parse(req.params.id);
      const { rows: [proposal] } = await c.query("SELECT * FROM finance_payment_proposals WHERE id=$1 AND org_id=$2 FOR UPDATE", [id, org(req)]);
      if (!proposal) throw new Failure(404, "Proposal not found");
      if (proposal.status !== "draft") throw new Failure(409, "Proposal is not awaiting approval");
      if (proposal.created_by === req.user!.userId) throw new Failure(409, "Creator cannot approve own payment proposal");
      const { rows: [updated] } = await c.query("UPDATE finance_payment_proposals SET status='approved',approved_by=$2,approved_at=now() WHERE id=$1 RETURNING *", [id, req.user!.userId]);
      await audit(c, req, "approve", "payment_proposal", id, "Payment proposal approved");
      return updated;
    });
    res.json({ success: true, data });
  } catch (e) { respond(res, e); }
});
router.post("/payment-proposals/:id/reject", requirePermission("Accounts Payable", "edit"), async (req: AuthRequest, res) => {
  try {
    const data = await tx(async c => {
      const id = positiveId.parse(req.params.id);
      const { rows: [proposal] } = await c.query("SELECT * FROM finance_payment_proposals WHERE id=$1 AND org_id=$2 FOR UPDATE", [id, org(req)]);
      if (!proposal) throw new Failure(404, "Proposal not found");
      if (!["draft", "approved"].includes(proposal.status)) throw new Failure(409, "Proposal cannot be rejected");
      const { rows: [updated] } = await c.query("UPDATE finance_payment_proposals SET status='rejected' WHERE id=$1 RETURNING *", [id]);
      await audit(c, req, "reject", "payment_proposal", id, "Payment proposal rejected");
      return updated;
    });
    res.json({ success: true, data });
  } catch (e) { respond(res, e); }
});
router.post("/payment-proposals/:id/execute", requirePermission("Accounts Payable", "edit"), async (req: AuthRequest, res) => {
  try {
    const data = await tx(async c => {
      const id = positiveId.parse(req.params.id);
      const { rows: [proposal] } = await c.query("SELECT * FROM finance_payment_proposals WHERE id=$1 AND org_id=$2 FOR UPDATE", [id, org(req)]);
      if (!proposal) throw new Failure(404, "Proposal not found");
      if (proposal.status !== "approved") throw new Failure(409, "Proposal requires approval");
      const { rows: lines } = await c.query("SELECT x.*,b.org_id,b.vendor_id,b.total_amount,b.amount_paid,b.status AS bill_status,v.status AS vendor_status FROM finance_payment_proposal_lines x JOIN ap_bills b ON b.id=x.bill_id JOIN ap_vendors v ON v.id=b.vendor_id WHERE x.proposal_id=$1 AND b.org_id=$2 ORDER BY b.id FOR UPDATE OF b,x", [id, org(req)]);
      if (!lines.length) throw new Failure(409, "Proposal has no bills");
      const payments = [];
      for (const line of lines) {
        if (line.payment_id) throw new Failure(409, "Proposal line is already executed");
        if (line.vendor_status !== "active" || ["draft","void","paid"].includes(line.bill_status)) throw new Failure(409, `Bill ${line.bill_id} is not payable`);
        const balance = cents(line.total_amount)-cents(line.amount_paid);
        if (cents(line.amount) > balance || balance <= 0n) throw new Failure(409, `Bill ${line.bill_id} balance changed; create a new proposal`);
        const paymentDate = proposal.payment_date instanceof Date ? proposal.payment_date.toISOString().slice(0,10) : String(proposal.payment_date).slice(0,10);
        const { rows: [payment] } = await c.query("INSERT INTO ap_payments (org_id,bill_id,vendor_id,payment_date,amount,method,reference,notes,created_by) VALUES ($1,$2,$3,$4,$5,'bank_transfer',$6,$7,$8) RETURNING *", [org(req), line.bill_id, line.vendor_id, paymentDate, line.amount, `PROPOSAL-${id}-${line.bill_id}`, "Approved payment proposal", req.user!.userId]);
        const paid = cents(line.amount_paid)+cents(line.amount);
        await c.query("UPDATE ap_bills SET amount_paid=$2,status=$3,updated_at=now() WHERE id=$1", [line.bill_id, formatCents(paid), paid === cents(line.total_amount) ? "paid" : "partial"]);
        await c.query("UPDATE finance_payment_proposal_lines SET payment_id=$2 WHERE id=$1", [line.id, payment.id]);
        payments.push(payment);
      }
      await c.query("UPDATE finance_payment_proposals SET status='executed',executed_by=$2,executed_at=now() WHERE id=$1", [id, req.user!.userId]);
      await audit(c, req, "execute", "payment_proposal", id, `${payments.length} payments recorded`);
      return payments;
    });
    res.json({ success: true, data, note: "Payments were recorded; banking settlement and journal posting remain separate controls" });
  } catch (e) { respond(res, e); }
});

router.get("/allocation-suggestions", requirePermission("Accounts Receivable", "view"), async (req: AuthRequest, res) => {
  try {
    const reference = z.string().trim().min(1).max(100).parse(req.query.reference);
    const customerId = positiveId.parse(req.query.customerId);
    const value = amount.parse(req.query.amount);
    if (cents(value) <= 0n) throw new Failure(422, "Amount must be positive");
    const { rows } = await pool.query(`SELECT i.id,i.invoice_number,i.due_date,(i.total_amount-i.amount_paid)::text AS outstanding,
      CASE WHEN lower(i.invoice_number)=lower($3) THEN 100 WHEN lower(i.invoice_number) LIKE lower($3)||'%' THEN 70 ELSE 0 END AS reference_score
      FROM ar_invoices i WHERE i.org_id=$1 AND i.customer_id=$2 AND i.status NOT IN ('draft','void','paid') AND i.total_amount>i.amount_paid
      ORDER BY reference_score DESC,i.due_date,i.id LIMIT 50`, [org(req), customerId, reference]);
    let remaining = cents(value);
    const data = rows.map(row => { const allocated = remaining > 0n ? (remaining < cents(row.outstanding) ? remaining : cents(row.outstanding)) : 0n; remaining -= allocated; return { ...row, suggestedAmount: formatCents(allocated) }; }).filter(row => cents(row.suggestedAmount) > 0n);
    res.json({ success: true, data, unallocated: formatCents(remaining) });
  } catch (e) { respond(res, e); }
});
router.post("/allocate", requirePermission("Accounts Receivable", "create"), async (req: AuthRequest, res) => {
  try {
    const input = z.object({ customerId: positiveId, paymentDate: date, method: z.enum(["bank_transfer","check","cash","card","other"]), reference: z.string().trim().min(1).max(100), allocations: z.array(z.object({ invoiceId: positiveId, amount })).min(1).max(100) }).parse(req.body);
    if (new Set(input.allocations.map(x => x.invoiceId)).size !== input.allocations.length) throw new Failure(422, "Duplicate invoices");
    const data = await tx(async c => {
      const ids = input.allocations.map(x => x.invoiceId);
      const { rows } = await c.query("SELECT i.* FROM ar_invoices i JOIN ar_customers c ON c.id=i.customer_id WHERE i.id=ANY($1::integer[]) AND i.org_id=$2 AND i.customer_id=$3 AND c.status='active' ORDER BY i.id FOR UPDATE OF i", [ids, org(req), input.customerId]);
      if (rows.length !== ids.length) throw new Failure(422, "Invoices must belong to an active customer in this company");
      const payments = [];
      for (const allocation of input.allocations) {
        const invoice = rows.find(row => row.id === allocation.invoiceId);
        const paid = cents(invoice.amount_paid)+cents(allocation.amount);
        if (cents(allocation.amount) <= 0n || paid > cents(invoice.total_amount) || ["draft","void","paid"].includes(invoice.status)) throw new Failure(409, `Invoice ${invoice.id} cannot accept this allocation`);
        const { rows: [payment] } = await c.query("INSERT INTO ar_payments (org_id,invoice_id,customer_id,payment_date,amount,method,reference,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *", [org(req), invoice.id, input.customerId, input.paymentDate, allocation.amount, input.method, input.reference, req.user!.userId]);
        await c.query("UPDATE ar_invoices SET amount_paid=$2,status=$3,updated_at=now() WHERE id=$1", [invoice.id, formatCents(paid), paid === cents(invoice.total_amount) ? "paid" : "partial"]);
        await audit(c, req, "create", "ar_payment", payment.id, `Allocation ${input.reference} to invoice ${invoice.id}`);
        payments.push(payment);
      }
      return payments;
    });
    res.status(201).json({ success: true, data, note: "Allocations recorded; journal posting uses the subledger posting queue" });
  } catch (e) { respond(res, e); }
});

router.get("/three-way-match/:id", requirePermission("Accounts Payable", "view"), async (req: AuthRequest, res) => {
  try {
    const invoiceId = positiveId.parse(req.params.id);
    const { rows: [invoice] } = await pool.query("SELECT * FROM purchase_invoices WHERE id=$1 AND org_id=$2", [invoiceId, org(req)]);
    if (!invoice) throw new Failure(404, "Purchase invoice not found");
    const { rows: [po] } = invoice.po_id ? await pool.query("SELECT vendor_id FROM purchase_orders WHERE id=$1 AND org_id=$2", [invoice.po_id, org(req)]) : { rows: [] };
    const { rows } = await pool.query(`SELECT x.id AS invoice_line_id,x.po_line_id,x.quantity AS invoice_qty,x.unit_price AS invoice_price,
      x.amount AS invoice_amount,p.quantity AS ordered_qty,p.unit_price AS ordered_price,p.po_id,
      g.id AS receipt_id,g.status AS receipt_status,coalesce(gr.accepted_qty,0) AS accepted_qty
      FROM purchase_invoice_lines x LEFT JOIN purchase_order_lines p ON p.id=x.po_line_id AND p.po_id=$2
      LEFT JOIN goods_receipt_notes g ON g.id=$3 AND g.po_id=$2 AND g.org_id=$4 AND g.vendor_id=$5
      LEFT JOIN LATERAL (SELECT sum(r.accepted_qty) AS accepted_qty FROM goods_receipt_lines r WHERE r.grn_id=g.id AND r.po_line_id=x.po_line_id) gr ON true
      WHERE x.invoice_id=$1 ORDER BY x.sequence,x.id`, [invoiceId, invoice.po_id, invoice.grn_id, org(req), invoice.vendor_id]);
    const issues: string[] = [];
    if (!invoice.po_id) issues.push("Purchase order is missing");
    if (!po || po.vendor_id !== invoice.vendor_id) issues.push("Purchase order vendor differs from invoice vendor");
    if (!invoice.grn_id) issues.push("Goods receipt is missing");
    if (!rows.length) issues.push("Invoice lines are missing");
    const lineTotal = rows.reduce((sum: bigint, line: any) => sum + cents(line.invoice_amount), 0n);
    if (lineTotal !== cents(invoice.subtotal) || lineTotal + cents(invoice.tax_amount) !== cents(invoice.total_amount)) issues.push("Invoice header does not balance with its lines and tax");
    const lines = rows.map(line => {
      const lineIssues: string[] = [];
      if (!line.po_line_id || !line.po_id) lineIssues.push("PO line is missing or belongs to another order");
      if (!line.receipt_id || line.receipt_status !== "accepted") lineIssues.push("Accepted goods receipt is missing");
      if (line.receipt_id && Number(line.invoice_qty) > Number(line.accepted_qty)) lineIssues.push("Invoice quantity exceeds accepted receipt quantity");
      if (line.po_id && cents(line.invoice_price) > cents(line.ordered_price)) lineIssues.push("Invoice unit price exceeds PO price");
      if (line.po_id && Number(line.invoice_qty) > Number(line.ordered_qty)) lineIssues.push("Invoice quantity exceeds ordered quantity");
      return { ...line, issues: lineIssues, matched: lineIssues.length === 0 };
    });
    if (lines.some(line => !line.matched)) issues.push("One or more lines failed matching");
    res.json({ success: true, data: { invoiceId, matched: issues.length === 0, issues, lines } });
  } catch (e) { respond(res, e); }
});

router.get("/reconciliation", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`WITH src AS (
      SELECT 'ar_invoice' AS kind,id,org_id,total_amount AS amount,status FROM ar_invoices
      UNION ALL SELECT 'ar_payment',id,org_id,amount,'recorded' FROM ar_payments
      UNION ALL SELECT 'ap_bill',id,org_id,total_amount,status FROM ap_bills
      UNION ALL SELECT 'ap_payment',id,org_id,amount,'recorded' FROM ap_payments
    ) SELECT s.kind,count(*)::int AS source_count,coalesce(sum(s.amount),0)::text AS source_total,
      count(p.id)::int AS linked_count,count(p.id) FILTER (WHERE e.status='posted')::int AS posted_count,
      coalesce(sum(s.amount) FILTER (WHERE p.id IS NULL),0)::text AS unlinked_total,
      coalesce(sum(s.amount) FILTER (WHERE p.id IS NOT NULL AND e.status<>'posted'),0)::text AS pending_total,
      coalesce(sum(abs(s.amount-p.source_total)) FILTER (WHERE p.id IS NOT NULL),0)::text AS changed_total,
      coalesce(sum(j.debit) FILTER (WHERE e.status='posted'),0)::text AS journal_debit_total,
      coalesce(sum(j.credit) FILTER (WHERE e.status='posted'),0)::text AS journal_credit_total,
      coalesce(sum(abs(p.source_total-j.debit)) FILTER (WHERE e.status='posted'),0)::text AS posting_variance
      FROM src s LEFT JOIN finance_subledger_postings p ON p.org_id=s.org_id AND p.source_type=s.kind AND p.source_id=s.id
      LEFT JOIN finance_advanced_entries e ON e.id=p.entry_id
      LEFT JOIN LATERAL (SELECT coalesce(sum(debit),0) AS debit,coalesce(sum(credit),0) AS credit FROM finance_advanced_lines WHERE entry_id=e.id) j ON true
      WHERE s.org_id=$1 AND s.status NOT IN ('draft','void') GROUP BY s.kind ORDER BY s.kind`, [org(req)]);
    res.json({ success: true, data: rows });
  } catch (e) { respond(res, e); }
});

export default router;
