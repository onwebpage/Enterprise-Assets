import { Router } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
type PoolClient = {
  query: (
    sql: string,
    values?: unknown[],
  ) => Promise<{ rows: any[]; rowCount: number | null }>;
  release: () => void;
};
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { requirePermission } from "../middlewares/requirePermission";
import { resolveRoleModulePermissions } from "../lib/rbac";
import {
  cents,
  formatCents,
  journalTotals,
  nextAccrualDate,
  yearEndLines,
} from "../lib/accountingMath";

const router = Router();
router.use(requireAuth);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.string().regex(/^\d+(?:\.\d{1,2})?$/);
const id = z.coerce.number().int().positive();
const ledgerInput = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  gaap: z.string().trim().min(1).max(60),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/),
  isPrimary: z.boolean().default(false),
  requiresApproval: z.boolean().default(true),
});
const lineInput = z.object({
  accountId: id,
  debit: money.default("0"),
  credit: money.default("0"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  transactionAmount: money,
  exchangeRate: z.string().regex(/^\d+(?:\.\d{1,8})?$/),
  description: z.string().max(500).optional(),
});
const entryInput = z.object({
  ledgerId: id,
  date,
  reference: z.string().max(100).optional(),
  memo: z.string().trim().min(1).max(500),
  lines: z.array(lineInput).min(2).max(200),
});
const accrualInput = z.object({
  ledgerId: id,
  name: z.string().trim().min(1).max(120),
  debitAccountId: id,
  creditAccountId: id,
  amount: money,
  frequency: z.enum(["monthly", "quarterly"]),
  startDate: date,
  endDate: date.optional(),
});

class FinanceError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function org(req: AuthRequest): number {
  const value = req.user?.orgId;
  if (!value) throw new FinanceError(403, "Select a company first");
  return value;
}
function isDate(value: string): boolean {
  return (
    !Number.isNaN(Date.parse(value)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}
function pgDate(value: unknown): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10);
}
function failure(res: any, error: unknown) {
  if (error instanceof z.ZodError)
    return res.status(422).json({
      success: false,
      error: "Invalid request",
      details: error.issues,
    });
  if (error instanceof FinanceError)
    return res
      .status(error.status)
      .json({ success: false, error: error.message });
  console.error(error);
  return res
    .status(500)
    .json({ success: false, error: "Financial accounting operation failed" });
}
async function optionalCount(
  query: string,
  params: unknown[],
): Promise<number> {
  try {
    return (await pool.query(query, params)).rows[0].count;
  } catch (error: any) {
    if (error?.code === "42P01") return 0;
    throw error;
  }
}
async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
async function audit(
  client: PoolClient,
  req: AuthRequest,
  action: string,
  entity: string,
  entityId: number,
  detail: string,
) {
  await client.query(
    "INSERT INTO audit_logs (org_id,user_id,user_email,user_name,module,action,entity_type,entity_id,description) VALUES ($1,$2,$3,$4,'finance',$5,$6,$7,$8)",
    [
      org(req),
      req.user!.userId,
      req.user!.email,
      req.user!.email,
      action,
      entity,
      entityId,
      detail,
    ],
  );
}
async function ledger(
  client: PoolClient,
  orgId: number,
  ledgerId: number,
  lock = false,
) {
  const result = await client.query(
    `SELECT * FROM finance_ledgers WHERE id=$1 AND org_id=$2 AND active=true${lock ? " FOR UPDATE" : ""}`,
    [ledgerId, orgId],
  );
  if (!result.rows[0]) throw new FinanceError(404, "Ledger not found");
  return result.rows[0];
}
async function assertOpen(
  client: PoolClient,
  orgId: number,
  entryDate: string,
) {
  const { rows } = await client.query(
    "SELECT name,status FROM financial_periods WHERE org_id=$1 AND start_date<=$2 AND end_date>=$2 ORDER BY id DESC LIMIT 1 FOR SHARE",
    [orgId, entryDate],
  );
  if (rows[0] && rows[0].status !== "open")
    throw new FinanceError(
      409,
      `${rows[0].name} is ${rows[0].status} and does not accept postings`,
    );
}
async function checkAccounts(client: PoolClient, orgId: number, ids: number[]) {
  const { rows } = await client.query(
    "SELECT id FROM chart_of_accounts WHERE id=ANY($1::integer[]) AND (org_id=$2 OR org_id IS NULL) AND status='active'",
    [ids, orgId],
  );
  if (rows.length !== new Set(ids).size)
    throw new FinanceError(
      422,
      "All lines must use active accounts in this company",
    );
}
function validateLines(lines: z.infer<typeof lineInput>[]) {
  try {
    journalTotals(lines);
  } catch (error) {
    throw new FinanceError(
      422,
      error instanceof Error ? error.message : "Invalid journal lines",
    );
  }
}
async function createEntry(
  client: PoolClient,
  req: AuthRequest,
  input: z.infer<typeof entryInput>,
  sourceType = "manual",
  sourceId: string | null = null,
) {
  const orgId = org(req);
  const led = await ledger(client, orgId, input.ledgerId);
  if (!isDate(input.date)) throw new FinanceError(422, "Invalid posting date");
  await assertOpen(client, orgId, input.date);
  await checkAccounts(
    client,
    orgId,
    input.lines.map((line) => line.accountId),
  );
  validateLines(input.lines);
  const { rows } = await client.query(
    "INSERT INTO finance_advanced_entries (org_id,ledger_id,entry_date,reference,memo,source_type,source_id,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [
      orgId,
      led.id,
      input.date,
      input.reference ?? null,
      input.memo,
      sourceType,
      sourceId,
      req.user!.userId,
    ],
  );
  await client.query(
    `INSERT INTO finance_advanced_lines (entry_id,account_id,debit,credit,currency,transaction_amount,exchange_rate,description)
     SELECT $1, x.account_id, x.debit, x.credit, x.currency, x.transaction_amount, x.exchange_rate, x.description
     FROM jsonb_to_recordset($2::jsonb) AS x(account_id integer,debit numeric,credit numeric,currency text,transaction_amount numeric,exchange_rate numeric,description text)`,
    [
      rows[0].id,
      JSON.stringify(
        input.lines.map((line) => ({
          account_id: line.accountId,
          debit: line.debit,
          credit: line.credit,
          currency: line.currency,
          transaction_amount: line.transactionAmount,
          exchange_rate: line.exchangeRate,
          description: line.description ?? null,
        })),
      ),
    ],
  );
  await audit(
    client,
    req,
    "create",
    "advanced_journal",
    Number(rows[0].id),
    sourceType,
  );
  return rows[0];
}

router.get(
  "/ledgers",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT * FROM finance_ledgers WHERE org_id=$1 ORDER BY is_primary DESC, code",
        [org(req)],
      );
      res.json({ success: true, data: rows });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.get(
  "/accounts",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT id,code,name,type FROM chart_of_accounts WHERE (org_id=$1 OR org_id IS NULL) AND status='active' ORDER BY code",
        [org(req)],
      );
      res.json({ success: true, data: rows });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/ledgers",
  requirePermission("finance", "create"),
  async (req: AuthRequest, res) => {
    const parsed = ledgerInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({
        success: false,
        error: "Invalid ledger",
        details: parsed.error.issues,
      });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        const orgId = org(req);
        const input = parsed.data;
        const existing = await client.query(
          "SELECT id FROM finance_ledgers WHERE org_id=$1 AND is_primary=true",
          [orgId],
        );
        const company = await client.query(
          "SELECT coalesce(currency, 'INR') AS currency FROM organizations WHERE id=$1",
          [orgId],
        );
        if (company.rows[0]?.currency !== input.currency)
          throw new FinanceError(
            422,
            "Ledger currency must match the company functional currency",
          );
        if (
          (input.isPrimary && existing.rowCount) ||
          (!input.isPrimary && !existing.rowCount)
        ) {
          if (input.isPrimary)
            throw new FinanceError(409, "A primary ledger already exists");
          throw new FinanceError(422, "Create the primary ledger first");
        }
        const { rows } = await client.query(
          "INSERT INTO finance_ledgers (org_id,code,name,gaap,currency,is_primary,requires_approval,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
          [
            orgId,
            input.code,
            input.name,
            input.gaap,
            input.currency,
            input.isPrimary,
            input.requiresApproval,
            req.user!.userId,
          ],
        );
        await audit(
          client,
          req,
          "create",
          "ledger",
          Number(rows[0].id),
          input.code,
        );
        return rows[0];
      });
      res.status(201).json({ success: true, data });
    } catch (e: any) {
      if (e?.code === "23505") {
        res
          .status(409)
          .json({ success: false, error: "Ledger code already exists" });
        return;
      }
      failure(res, e);
    }
  },
);
router.get(
  "/entries",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const ledgerId = req.query.ledgerId ? id.parse(req.query.ledgerId) : null;
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const { rows } = await pool.query(
        "SELECT e.*,l.code AS ledger_code,l.gaap FROM finance_advanced_entries e JOIN finance_ledgers l ON l.id=e.ledger_id WHERE e.org_id=$1 AND ($2::bigint IS NULL OR e.ledger_id=$2) ORDER BY e.id DESC LIMIT $3",
        [org(req), ledgerId, limit],
      );
      res.json({ success: true, data: rows });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.get(
  "/entries/:id",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const entryId = id.parse(req.params.id);
      const { rows } = await pool.query(
        "SELECT * FROM finance_advanced_entries WHERE id=$1 AND org_id=$2",
        [entryId, org(req)],
      );
      if (!rows[0]) throw new FinanceError(404, "Entry not found");
      const lines = await pool.query(
        "SELECT x.*,a.code AS account_code,a.name AS account_name FROM finance_advanced_lines x JOIN chart_of_accounts a ON a.id=x.account_id WHERE x.entry_id=$1 ORDER BY x.id",
        [entryId],
      );
      res.json({ success: true, data: { ...rows[0], lines: lines.rows } });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/entries",
  requirePermission("finance", "create"),
  async (req: AuthRequest, res) => {
    const parsed = entryInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({
        success: false,
        error: "Invalid entry",
        details: parsed.error.issues,
      });
      return;
    }
    try {
      const data = await transaction((client) =>
        createEntry(client, req, parsed.data),
      );
      res.status(201).json({ success: true, data });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/entries/:id/approve",
  requirePermission("finance", "edit"),
  async (req: AuthRequest, res) => {
    try {
      const data = await transaction(async (client) => {
        const entryId = id.parse(req.params.id);
        const { rows } = await client.query(
          "SELECT e.*,l.requires_approval FROM finance_advanced_entries e JOIN finance_ledgers l ON l.id=e.ledger_id WHERE e.id=$1 AND e.org_id=$2 FOR UPDATE OF e",
          [entryId, org(req)],
        );
        const entry = rows[0];
        if (!entry) throw new FinanceError(404, "Entry not found");
        if (entry.status !== "draft")
          throw new FinanceError(409, "Only draft entries can be approved");
        if (entry.created_by === req.user!.userId)
          throw new FinanceError(403, "The creator cannot approve this entry");
        const updated = await client.query(
          "UPDATE finance_advanced_entries SET status='approved',approved_by=$2,approved_at=now() WHERE id=$1 RETURNING *",
          [entryId, req.user!.userId],
        );
        await audit(
          client,
          req,
          "approve",
          "advanced_journal",
          entryId,
          entry.memo,
        );
        return updated.rows[0];
      });
      res.json({ success: true, data });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/entries/:id/post",
  requirePermission("finance", "edit"),
  async (req: AuthRequest, res) => {
    try {
      const data = await transaction(async (client) => {
        const entryId = id.parse(req.params.id);
        const { rows } = await client.query(
          "SELECT e.*,l.requires_approval FROM finance_advanced_entries e JOIN finance_ledgers l ON l.id=e.ledger_id WHERE e.id=$1 AND e.org_id=$2 AND l.org_id=$2 FOR UPDATE OF e",
          [entryId, org(req)],
        );
        const entry = rows[0];
        if (!entry) throw new FinanceError(404, "Entry not found");
        if (entry.status === "posted")
          throw new FinanceError(409, "Entry is already posted");
        if (entry.requires_approval && entry.status !== "approved")
          throw new FinanceError(409, "Approval is required before posting");
        await assertOpen(client, org(req), pgDate(entry.entry_date));
        const lineResult = await client.query(
          "SELECT account_id,debit,credit FROM finance_advanced_lines WHERE entry_id=$1",
          [entryId],
        );
        if (lineResult.rows.length < 2)
          throw new FinanceError(422, "At least two lines are required");
        await checkAccounts(
          client,
          org(req),
          lineResult.rows.map((x) => x.account_id),
        );
        const debit = lineResult.rows.reduce((n, x) => n + cents(x.debit), 0n);
        const credit = lineResult.rows.reduce(
          (n, x) => n + cents(x.credit),
          0n,
        );
        if (debit !== credit)
          throw new FinanceError(422, "Entry is not balanced");
        const updated = await client.query(
          "UPDATE finance_advanced_entries SET status='posted',posted_by=$2,posted_at=now() WHERE id=$1 RETURNING *",
          [entryId, req.user!.userId],
        );
        await audit(
          client,
          req,
          "post",
          "advanced_journal",
          entryId,
          entry.memo,
        );
        return updated.rows[0];
      });
      res.json({ success: true, data });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/entries/:id/reverse",
  requirePermission("finance", "edit"),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({ date, memo: z.string().trim().min(1).max(500) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ success: false, error: "Invalid reversal" });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        const entryId = id.parse(req.params.id);
        const { rows } = await client.query(
          "SELECT * FROM finance_advanced_entries WHERE id=$1 AND org_id=$2 FOR UPDATE",
          [entryId, org(req)],
        );
        const original = rows[0];
        if (!original || original.status !== "posted")
          throw new FinanceError(409, "Only posted entries can be reversed");
        const old = await client.query(
          "SELECT * FROM finance_advanced_lines WHERE entry_id=$1 ORDER BY id",
          [entryId],
        );
        const input = {
          ledgerId: Number(original.ledger_id),
          date: parsed.data.date,
          reference: `REV-${entryId}`,
          memo: parsed.data.memo,
          lines: old.rows.map((x: any) => ({
            accountId: x.account_id,
            debit: x.credit,
            credit: x.debit,
            currency: x.currency,
            transactionAmount: x.transaction_amount,
            exchangeRate: x.exchange_rate,
            description: `Reversal of ${entryId}`,
          })),
        };
        const reverse = await createEntry(
          client,
          req,
          input,
          "reversal",
          String(entryId),
        );
        await client.query(
          "UPDATE finance_advanced_entries SET reversal_of=$2 WHERE id=$1",
          [reverse.id, entryId],
        );
        return reverse;
      });
      res.status(201).json({ success: true, data });
    } catch (e: any) {
      if (e?.code === "23505") {
        res
          .status(409)
          .json({ success: false, error: "Entry already reversed" });
        return;
      }
      failure(res, e);
    }
  },
);

// Every ledger includes existing posted GL lines without rewriting historical data.
router.get(
  "/universal-journal",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const orgId = org(req),
        ledgerId = id.parse(req.query.ledgerId);
      const from = date.parse(req.query.from),
        to = date.parse(req.query.to);
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1)),
        limit = Math.min(
          100,
          Math.max(1, Math.floor(Number(req.query.limit) || 50)),
        );
      if (!isDate(from) || !isDate(to) || to < from)
        throw new FinanceError(422, "Invalid date range");
      const led = await pool.query(
        "SELECT * FROM finance_ledgers WHERE id=$1 AND org_id=$2",
        [ledgerId, orgId],
      );
      if (!led.rows[0]) throw new FinanceError(404, "Ledger not found");
      const { rows } = await pool.query(
        `SELECT source,entry_id,entry_date,reference,memo,account_id,account_code,account_name,debit,credit,currency FROM (
    SELECT 'advanced' AS source,e.id::text AS entry_id,e.entry_date,e.reference,e.memo,x.account_id,a.code AS account_code,a.name AS account_name,x.debit,x.credit,x.currency FROM finance_advanced_entries e JOIN finance_advanced_lines x ON x.entry_id=e.id JOIN chart_of_accounts a ON a.id=x.account_id WHERE e.org_id=$1 AND e.ledger_id=$2 AND e.status='posted' AND e.entry_date BETWEEN $3::date AND $4::date
    UNION ALL
    SELECT 'legacy' AS source,j.id::text,j.date::date,j.reference,j.memo,x.account_id,a.code,a.name,x.debit,x.credit,$5::text FROM journal_entries j JOIN journal_entry_lines x ON x.journal_entry_id=j.id JOIN chart_of_accounts a ON a.id=x.account_id WHERE j.org_id=$1 AND j.status='posted' AND j.date BETWEEN $3 AND $4 
  ) u ORDER BY entry_date DESC,source,entry_id,account_id LIMIT $6 OFFSET $7`,
        [
          orgId,
          ledgerId,
          from,
          to,
          led.rows[0].currency,
          limit,
          (page - 1) * limit,
        ],
      );
      res.json({ success: true, data: rows, page, limit });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.get(
  "/trial-balance",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const orgId = org(req),
        ledgerId = id.parse(req.query.ledgerId),
        asOf = date.parse(req.query.asOf);
      if (!isDate(asOf)) throw new FinanceError(422, "Invalid date");
      const led = await pool.query(
        "SELECT * FROM finance_ledgers WHERE id=$1 AND org_id=$2",
        [ledgerId, orgId],
      );
      if (!led.rows[0]) throw new FinanceError(404, "Ledger not found");
      const { rows } = await pool.query(
        `WITH movements AS (
    SELECT x.account_id,x.debit,x.credit FROM finance_advanced_entries e JOIN finance_advanced_lines x ON x.entry_id=e.id WHERE e.org_id=$1 AND e.ledger_id=$2 AND e.status='posted' AND e.entry_date<=$3::date
    UNION ALL SELECT x.account_id,x.debit,x.credit FROM journal_entries j JOIN journal_entry_lines x ON x.journal_entry_id=j.id WHERE j.org_id=$1 AND j.status='posted' AND j.date<=$3 
  ) SELECT a.id AS account_id,a.code,a.name,a.type,coalesce(sum(m.debit),0)::numeric(18,2) AS debit,coalesce(sum(m.credit),0)::numeric(18,2) AS credit,(coalesce(sum(m.debit),0)-coalesce(sum(m.credit),0))::numeric(18,2) AS balance FROM movements m JOIN chart_of_accounts a ON a.id=m.account_id GROUP BY a.id,a.code,a.name,a.type ORDER BY a.code`,
        [orgId, ledgerId, asOf],
      );
      const totalDebit = rows.reduce((n, x) => n + cents(x.debit), 0n),
        totalCredit = rows.reduce((n, x) => n + cents(x.credit), 0n);
      res.json({
        success: true,
        data: rows,
        totals: {
          debit: formatCents(totalDebit),
          credit: formatCents(totalCredit),
          balanced: totalDebit === totalCredit,
        },
      });
    } catch (e) {
      failure(res, e);
    }
  },
);

router.get(
  "/accruals",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT * FROM finance_accrual_rules WHERE org_id=$1 ORDER BY next_date,id",
        [org(req)],
      );
      res.json({ success: true, data: rows });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/accruals",
  requirePermission("finance", "create"),
  async (req: AuthRequest, res) => {
    const parsed = accrualInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({
        success: false,
        error: "Invalid accrual rule",
        details: parsed.error.issues,
      });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        const x = parsed.data;
        if (
          x.debitAccountId === x.creditAccountId ||
          !isDate(x.startDate) ||
          (x.endDate && (!isDate(x.endDate) || x.endDate < x.startDate))
        )
          throw new FinanceError(422, "Invalid accrual accounts or dates");
        await ledger(client, org(req), x.ledgerId);
        await checkAccounts(client, org(req), [
          x.debitAccountId,
          x.creditAccountId,
        ]);
        const { rows } = await client.query(
          "INSERT INTO finance_accrual_rules (org_id,ledger_id,name,debit_account_id,credit_account_id,amount,frequency,start_date,end_date,next_date,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$10) RETURNING *",
          [
            org(req),
            x.ledgerId,
            x.name,
            x.debitAccountId,
            x.creditAccountId,
            x.amount,
            x.frequency,
            x.startDate,
            x.endDate ?? null,
            req.user!.userId,
          ],
        );
        await audit(
          client,
          req,
          "create",
          "accrual_rule",
          Number(rows[0].id),
          x.name,
        );
        return rows[0];
      });
      res.status(201).json({ success: true, data });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/accruals/run",
  requirePermission("finance", "edit"),
  async (req: AuthRequest, res) => {
    const parsed = z.object({ asOf: date }).safeParse(req.body);
    if (!parsed.success || !isDate(parsed.data.asOf)) {
      res.status(422).json({ success: false, error: "Invalid run date" });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        const { rows } = await client.query(
          "SELECT r.*,l.currency FROM finance_accrual_rules r JOIN finance_ledgers l ON l.id=r.ledger_id WHERE r.org_id=$1 AND r.active=true AND r.next_date<=$2::date AND (r.end_date IS NULL OR r.next_date<=r.end_date) ORDER BY r.id FOR UPDATE OF r",
          [org(req), parsed.data.asOf],
        );
        const created = [];
        for (const rule of rows) {
          let day = pgDate(rule.next_date);
          let generated = 0;
          while (
            day <= parsed.data.asOf &&
            (!rule.end_date || day <= pgDate(rule.end_date))
          ) {
            if (++generated > 120)
              throw new FinanceError(
                422,
                "Accrual backlog exceeds 120 periods; run a shorter date range",
              );
            const line = (
              accountId: number,
              debit: string,
              credit: string,
            ) => ({
              accountId,
              debit,
              credit,
              currency: rule.currency,
              transactionAmount: rule.amount,
              exchangeRate: "1",
            });
            const entry = await createEntry(
              client,
              req,
              {
                ledgerId: Number(rule.ledger_id),
                date: day,
                reference: `ACCR-${rule.id}-${day}`,
                memo: rule.name,
                lines: [
                  line(rule.debit_account_id, rule.amount, "0"),
                  line(rule.credit_account_id, "0", rule.amount),
                ],
              },
              "accrual",
              `${rule.id}:${day}`,
            );
            created.push(entry);
            day = nextAccrualDate(
              day,
              pgDate(rule.start_date),
              rule.frequency === "monthly" ? 1 : 3,
            );
          }
          await client.query(
            "UPDATE finance_accrual_rules SET next_date=$2 WHERE id=$1",
            [rule.id, day],
          );
        }
        return created;
      });
      res.json({ success: true, data });
    } catch (e: any) {
      if (e?.code === "23505") {
        res.status(409).json({
          success: false,
          error: "An accrual for this period already exists",
        });
        return;
      }
      failure(res, e);
    }
  },
);
router.get(
  "/close-monitor",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const orgId = org(req);
      const [legacy, advanced, periods, intercompany, revaluations, accruals] =
        await Promise.all([
          pool.query(
            "SELECT count(*)::int AS drafts FROM journal_entries WHERE org_id=$1 AND status='draft'",
            [orgId],
          ),
          pool.query(
            "SELECT status,count(*)::int AS count FROM finance_advanced_entries WHERE org_id=$1 AND status<>'posted' GROUP BY status",
            [orgId],
          ),
          pool.query(
            "SELECT id,name,start_date,end_date,status,is_year_end FROM financial_periods WHERE org_id=$1 ORDER BY end_date DESC LIMIT 12",
            [orgId],
          ),
          optionalCount(
            "SELECT count(*)::int AS count FROM intercompany_transactions WHERE (from_org_id=$1 OR to_org_id=$1) AND status IN ('posted','settled')",
            [orgId],
          ),
          optionalCount(
            "SELECT count(*)::int AS count FROM currency_revaluation_runs WHERE org_id=$1 AND status='draft'",
            [orgId],
          ),
          pool.query(
            "SELECT count(*)::int AS count FROM finance_accrual_rules WHERE org_id=$1 AND active=true AND next_date<=current_date AND (end_date IS NULL OR next_date<=end_date)",
            [orgId],
          ),
        ]);
      res.json({
        success: true,
        data: {
          legacyDrafts: legacy.rows[0].drafts,
          advancedPending: advanced.rows,
          periods: periods.rows,
          unresolvedIntercompany: intercompany,
          draftRevaluations: revaluations,
          dueAccruals: accruals.rows[0].count,
        },
      });
    } catch (e) {
      failure(res, e);
    }
  },
);

router.get(
  "/consolidations",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT * FROM finance_consolidation_runs WHERE org_id=$1 ORDER BY id DESC LIMIT 50",
        [org(req)],
      );
      res.json({ success: true, data: rows });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.get(
  "/consolidations/:id",
  requirePermission("finance", "view"),
  async (req: AuthRequest, res) => {
    try {
      const runId = id.parse(req.params.id);
      const { rows } = await pool.query(
        "SELECT * FROM finance_consolidation_runs WHERE id=$1 AND org_id=$2",
        [runId, org(req)],
      );
      if (!rows[0]) throw new FinanceError(404, "Consolidation not found");
      const lines = await pool.query(
        "SELECT * FROM finance_consolidation_lines WHERE run_id=$1 ORDER BY account_code",
        [runId],
      );
      res.json({ success: true, data: { ...rows[0], lines: lines.rows } });
    } catch (e) {
      failure(res, e);
    }
  },
);
router.post(
  "/consolidations",
  requirePermission("finance", "edit"),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({ ledgerCode: z.string().trim().min(1).max(20), asOf: date })
      .safeParse(req.body);
    if (!parsed.success || !isDate(parsed.data.asOf)) {
      res
        .status(422)
        .json({ success: false, error: "Invalid consolidation input" });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        const parent = await client.query(
          "SELECT tenant_id FROM organizations WHERE id=$1",
          [org(req)],
        );
        const entities = await client.query(
          "SELECT id,coalesce(currency,'INR') AS currency FROM organizations WHERE status='active' AND ($1::integer IS NULL AND id=$2 OR $1::integer IS NOT NULL AND tenant_id=$1) ORDER BY id",
          [parent.rows[0]?.tenant_id ?? null, org(req)],
        );
        if (!entities.rows.length)
          throw new FinanceError(422, "No active companies in scope");
        const orgIds: number[] = entities.rows.map((x: any) => x.id);
        if (new Set(entities.rows.map((x: any) => x.currency)).size !== 1)
          throw new FinanceError(
            422,
            "Consolidation requires a common functional currency; translate companies first",
          );
        const access = await client.query(
          "SELECT organization_id,role_id FROM organization_memberships WHERE user_id=$1 AND organization_id=ANY($2::integer[])",
          [req.user!.userId, orgIds],
        );
        if (access.rows.length !== orgIds.length)
          throw new FinanceError(
            403,
            "Membership in every consolidated company is required",
          );
        for (const membership of access.rows) {
          const rights = await resolveRoleModulePermissions(
            membership.role_id,
            "finance",
          );
          if (!rights.canView)
            throw new FinanceError(
              403,
              "Finance access is required in every consolidated company",
            );
        }
        const ledgers = await client.query(
          "SELECT id,org_id,currency FROM finance_ledgers WHERE org_id=ANY($1::integer[]) AND code=$2 AND active=true",
          [orgIds, parsed.data.ledgerCode],
        );
        if (ledgers.rows.length !== orgIds.length)
          throw new FinanceError(
            422,
            "Every company needs an active ledger with this code",
          );
        if (
          ledgers.rows.some(
            (item) => item.currency !== entities.rows[0].currency,
          )
        )
          throw new FinanceError(
            422,
            "Every consolidated ledger must use the group currency",
          );
        const ledgerIds = ledgers.rows.map((x: any) => x.id);
        const available = await client.query(
          "SELECT to_regclass('public.intercompany_transactions') AS table_name",
        );
        if (available.rows[0].table_name) {
          const exceptions = await client.query(
            "SELECT count(*)::int AS count FROM intercompany_transactions WHERE (from_org_id=ANY($1::integer[]) OR to_org_id=ANY($1::integer[])) AND status IN ('posted','settled') AND transaction_date<=$2",
            [orgIds, parsed.data.asOf],
          );
          if (exceptions.rows[0].count > 0)
            throw new FinanceError(
              409,
              `${exceptions.rows[0].count} intercompany transactions need elimination before consolidation`,
            );
        }
        const { rows } = await client.query(
          `WITH movements AS (
      SELECT x.account_id,x.debit,x.credit FROM journal_entries j JOIN journal_entry_lines x ON x.journal_entry_id=j.id WHERE j.org_id=ANY($1::integer[]) AND j.status='posted' AND j.date<=$2
      UNION ALL SELECT x.account_id,x.debit,x.credit FROM finance_advanced_entries e JOIN finance_advanced_lines x ON x.entry_id=e.id WHERE e.ledger_id=ANY($3::bigint[]) AND e.status='posted' AND e.entry_date<=$2::date
    ) SELECT a.code,a.type,max(a.name) AS name,sum(m.debit)::numeric(18,2) AS debit,sum(m.credit)::numeric(18,2) AS credit FROM movements m JOIN chart_of_accounts a ON a.id=m.account_id GROUP BY a.code,a.type ORDER BY a.code`,
          [orgIds, parsed.data.asOf, ledgerIds],
        );
        if (new Set(rows.map((x: any) => x.code)).size !== rows.length)
          throw new FinanceError(
            422,
            "Account codes have conflicting types across companies",
          );
        const debit = rows.reduce(
            (n: bigint, x: any) => n + cents(x.debit),
            0n,
          ),
          credit = rows.reduce((n: bigint, x: any) => n + cents(x.credit), 0n);
        if (debit !== credit)
          throw new FinanceError(409, "Group trial balance is not balanced");
        const run = await client.query(
          "INSERT INTO finance_consolidation_runs (org_id,ledger_code,as_of_date,currency,entity_count,total_debit,total_credit,unresolved_intercompany,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8) RETURNING *",
          [
            org(req),
            parsed.data.ledgerCode,
            parsed.data.asOf,
            entities.rows[0].currency,
            orgIds.length,
            formatCents(debit),
            formatCents(credit),
            req.user!.userId,
          ],
        );
        if (rows.length)
          await client.query(
            `INSERT INTO finance_consolidation_lines (run_id,account_code,account_name,account_type,debit,credit)
           SELECT $1,x.code,x.name,x.type,x.debit,x.credit
           FROM jsonb_to_recordset($2::jsonb) AS x(code text,name text,type text,debit numeric,credit numeric)`,
            [run.rows[0].id, JSON.stringify(rows)],
          );
        await audit(
          client,
          req,
          "create",
          "consolidation",
          Number(run.rows[0].id),
          `${parsed.data.ledgerCode} as of ${parsed.data.asOf}`,
        );
        return { ...run.rows[0], lines: rows };
      });
      res.status(201).json({ success: true, data });
    } catch (e) {
      failure(res, e);
    }
  },
);

router.post(
  "/year-end",
  requirePermission("finance", "create"),
  async (req: AuthRequest, res) => {
    const parsed = z
      .object({ ledgerId: id, periodId: id, retainedEarningsAccountId: id })
      .safeParse(req.body);
    if (!parsed.success) {
      res
        .status(422)
        .json({ success: false, error: "Invalid year-end request" });
      return;
    }
    try {
      const data = await transaction(async (client) => {
        const orgId = org(req);
        const selectedLedger = await ledger(
          client,
          orgId,
          parsed.data.ledgerId,
        );
        const periodResult = await client.query(
          "SELECT * FROM financial_periods WHERE id=$1 AND org_id=$2 AND is_year_end=true FOR SHARE",
          [parsed.data.periodId, orgId],
        );
        const period = periodResult.rows[0];
        if (!period) throw new FinanceError(404, "Year-end period not found");
        if (period.status !== "open")
          throw new FinanceError(
            409,
            "Reopen the period before preparing year-end entries",
          );
        const pending = await client.query(
          "SELECT count(*)::int AS count FROM finance_advanced_entries WHERE org_id=$1 AND ledger_id=$2 AND status<>'posted' AND entry_date BETWEEN $3::date AND $4::date",
          [orgId, selectedLedger.id, period.start_date, period.end_date],
        );
        if (pending.rows[0].count)
          throw new FinanceError(
            409,
            "Post all pending ledger entries before preparing year-end",
          );
        const dueAccruals = await client.query(
          "SELECT count(*)::int AS count FROM finance_accrual_rules WHERE org_id=$1 AND ledger_id=$2 AND active=true AND next_date<=$3::date AND (end_date IS NULL OR next_date<=end_date)",
          [orgId, selectedLedger.id, pgDate(period.end_date)],
        );
        if (dueAccruals.rows[0].count)
          throw new FinanceError(
            409,
            "Run and post due accruals before preparing year-end",
          );
        const available = await client.query(
          "SELECT to_regclass('public.intercompany_transactions') AS intercompany, to_regclass('public.currency_revaluation_runs') AS revaluations",
        );
        if (available.rows[0].intercompany) {
          const unresolved = await client.query(
            "SELECT count(*)::int AS count FROM intercompany_transactions WHERE (from_org_id=$1 OR to_org_id=$1) AND transaction_date BETWEEN $2 AND $3 AND status IN ('posted','settled')",
            [orgId, pgDate(period.start_date), pgDate(period.end_date)],
          );
          if (unresolved.rows[0].count)
            throw new FinanceError(
              409,
              "Eliminate intercompany transactions before preparing year-end",
            );
        }
        if (available.rows[0].revaluations) {
          const revaluations = await client.query(
            "SELECT count(*)::int AS count FROM currency_revaluation_runs WHERE org_id=$1 AND valuation_date BETWEEN $2 AND $3 AND status='draft'",
            [orgId, pgDate(period.start_date), pgDate(period.end_date)],
          );
          if (revaluations.rows[0].count)
            throw new FinanceError(
              409,
              "Post or void draft revaluations before preparing year-end",
            );
        }
        const retained = await client.query(
          "SELECT id FROM chart_of_accounts WHERE id=$1 AND (org_id=$2 OR org_id IS NULL) AND status='active' AND type='Equity'",
          [parsed.data.retainedEarningsAccountId, orgId],
        );
        if (!retained.rows[0])
          throw new FinanceError(
            422,
            "Select an active Equity account in this company",
          );
        const movements = await client.query(
          `WITH posted AS (
          SELECT x.account_id,x.debit,x.credit FROM journal_entries j JOIN journal_entry_lines x ON x.journal_entry_id=j.id WHERE j.org_id=$1 AND j.status='posted' AND j.date BETWEEN $3 AND $4
          UNION ALL SELECT x.account_id,x.debit,x.credit FROM finance_advanced_entries e JOIN finance_advanced_lines x ON x.entry_id=e.id WHERE e.org_id=$1 AND e.ledger_id=$2 AND e.status='posted' AND e.entry_date BETWEEN $3::date AND $4::date
        ) SELECT a.id,a.code,a.name,a.type,sum(p.debit)::numeric(18,2) AS debit,sum(p.credit)::numeric(18,2) AS credit FROM posted p JOIN chart_of_accounts a ON a.id=p.account_id WHERE a.type IN ('Income','Expense') GROUP BY a.id,a.code,a.name,a.type ORDER BY a.code`,
          [
            orgId,
            selectedLedger.id,
            pgDate(period.start_date),
            pgDate(period.end_date),
          ],
        );
        let lines: ReturnType<typeof yearEndLines>;
        try {
          lines = yearEndLines(
            movements.rows,
            parsed.data.retainedEarningsAccountId,
            selectedLedger.currency,
          );
        } catch (error) {
          throw new FinanceError(
            422,
            error instanceof Error ? error.message : "Invalid closing entry",
          );
        }
        return createEntry(
          client,
          req,
          {
            ledgerId: parsed.data.ledgerId,
            date: pgDate(period.end_date),
            reference: `YEC-${parsed.data.periodId}-${selectedLedger.code}`,
            memo: `Year-end closing ${period.name} (${selectedLedger.gaap})`,
            lines,
          },
          "year_end",
          String(parsed.data.periodId),
        );
      });
      res.status(201).json({ success: true, data });
    } catch (error: any) {
      if (error?.code === "23505") {
        res.status(409).json({
          success: false,
          error: "Year-end entry already exists for this ledger and period",
        });
        return;
      }
      failure(res, error);
    }
  },
);
export default router;
