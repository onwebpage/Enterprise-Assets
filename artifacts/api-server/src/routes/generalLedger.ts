/**
 * /api/finance/ledger — General Ledger: Journal Entries + Account Ledger View
 *
 * All routes require authentication + finance module permission.
 *
 * Journal Entry lifecycle:
 *   draft → posted (immutable) → void (reversal, future)
 *
 * Posting validates Σdebit == Σcredit and updates chart_of_accounts.balance.
 */
import { Router } from "express";
import { eq, and, ilike, isNull, or, sql, gte, lte, desc, asc, inArray } from "drizzle-orm";
import {
  db,
  journalEntries,
  journalEntryLines,
  chartOfAccounts,
  permissions,
  roles,
  auditLogs,
  financialPeriods,
} from "@workspace/db";
import {
  insertJournalEntrySchema,
  updateJournalEntrySchema,
} from "@workspace/db/schema";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { requirePermission } from "../middlewares/requirePermission";
import { resolveRoleModulePermissions } from "../lib/rbac";
import { assertPostingDateOpen } from "./periodClosing";
import { nextJournalNumber } from "../lib/journalNumber";
import { cents, formatCents } from "../lib/accountingMath";

const router = Router();
router.use(requireAuth);

// ── Helpers ───────────────────────────────────────────────────────────────────

function orgScope(req: AuthRequest) {
  const { orgId } = req.user!;
  return orgId !== null
    ? req.user!.branchId
      ? and(eq(journalEntries.orgId, orgId), or(eq(journalEntries.branchId, req.user!.branchId), isNull(journalEntries.branchId)))
      : eq(journalEntries.orgId, orgId)
    : sql`${journalEntries.orgId} is null`;
}

function coaOrgScope(req: AuthRequest) {
  const { orgId } = req.user!;
  return orgId !== null
    ? or(eq(chartOfAccounts.orgId, orgId), sql`${chartOfAccounts.orgId} is null`)
    : sql`${chartOfAccounts.orgId} is null`;
}

function inJournalScope(req: AuthRequest, entry: { orgId: number | null; branchId: number | null }) {
  return entry.orgId === req.user!.orgId &&
    (!req.user!.branchId || entry.branchId === null || entry.branchId === req.user!.branchId);
}

/** Fetch full JE with joined lines + account info. */
async function fetchJEWithLines(id: number) {
  const [header] = await db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.id, id))
    .limit(1);

  if (!header) return null;

  const lines = await db
    .select({
      id:             journalEntryLines.id,
      journalEntryId: journalEntryLines.journalEntryId,
      accountId:      journalEntryLines.accountId,
      accountCode:    chartOfAccounts.code,
      accountName:    chartOfAccounts.name,
      accountType:    chartOfAccounts.type,
      normalBalance:  chartOfAccounts.normalBalance,
      description:    journalEntryLines.description,
      debit:          journalEntryLines.debit,
      credit:         journalEntryLines.credit,
      sequence:       journalEntryLines.sequence,
    })
    .from(journalEntryLines)
    .innerJoin(chartOfAccounts, eq(journalEntryLines.accountId, chartOfAccounts.id))
    .where(eq(journalEntryLines.journalEntryId, id))
    .orderBy(asc(journalEntryLines.sequence), asc(journalEntryLines.id));

  return { ...header, lines };
}

// ── GET /api/finance/ledger/my-permissions ────────────────────────────────────
router.get("/my-permissions", async (req: AuthRequest, res) => {
  try {
    const { roleId } = req.user!;
    const perms = await resolveRoleModulePermissions(roleId, "finance");
    res.json({ success: true, data: perms });
  } catch {
    res.status(500).json({ success: false, error: "Failed to fetch permissions" });
  }
});

// ── GET /api/finance/ledger/journal-entries ───────────────────────────────────
// Query: search, dateFrom, dateTo, accountId, status, page, limit
router.get("/journal-entries", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const page  = Math.max(1, parseInt(String(req.query.page  ?? 1)));
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? 50))));
    const offset = (page - 1) * limit;
    const { search, dateFrom, dateTo, status, accountId } = req.query as Record<string, string>;

    const filters: any[] = [orgScope(req)];

    if (search?.trim()) {
      filters.push(
        or(
          ilike(journalEntries.entryNumber, `%${search.trim()}%`),
          ilike(journalEntries.memo,        `%${search.trim()}%`),
          ilike(journalEntries.reference,   `%${search.trim()}%`),
        ),
      );
    }
    if (status)   filters.push(eq(journalEntries.status, status));
    if (dateFrom) filters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   filters.push(lte(journalEntries.date, dateTo));

    // If filtering by accountId, restrict to JEs that have a line for that account
    if (accountId && !isNaN(parseInt(accountId))) {
      const accId = parseInt(accountId);
      const matchingEntries = db
        .selectDistinct({ jeId: journalEntryLines.journalEntryId })
        .from(journalEntryLines)
        .where(eq(journalEntryLines.accountId, accId));
      filters.push(inArray(journalEntries.id, matchingEntries));
    }

    const where = and(...filters);

    const [rows, [{ total }]] = await Promise.all([
      db.select().from(journalEntries).where(where).orderBy(desc(journalEntries.date), desc(journalEntries.id)).limit(limit).offset(offset),
      db.select({ total: sql<number>`count(*)::int` }).from(journalEntries).where(where),
    ]);

    res.json({ success: true, data: rows, total, page, limit, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to fetch journal entries" });
  }
});

// ── GET /api/finance/ledger/summary ──────────────────────────────────────────
// Ledger summary: per-account totals from posted JE lines, with optional date range.
// Query: dateFrom, dateTo
router.get("/summary", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { dateFrom, dateTo } = req.query as Record<string, string>;

    // Build date filters on the joined journal_entries table
    const jeFilters: any[] = [
      eq(journalEntries.status, "posted"),
      orgScope(req),
    ];
    if (dateFrom) jeFilters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   jeFilters.push(lte(journalEntries.date, dateTo));

    const rows = await db
      .select({
        accountId:     chartOfAccounts.id,
        accountCode:   chartOfAccounts.code,
        accountName:   chartOfAccounts.name,
        accountType:   chartOfAccounts.type,
        normalBalance: chartOfAccounts.normalBalance,
        currentBalance: chartOfAccounts.balance,
        totalDebit:  sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
        totalCredit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
        lineCount:   sql<number>`count(${journalEntryLines.id})::int`,
      })
      .from(journalEntryLines)
      .innerJoin(journalEntries,  and(...jeFilters.map((f) => f), eq(journalEntries.id, journalEntryLines.journalEntryId)))
      .innerJoin(chartOfAccounts, and(eq(chartOfAccounts.id, journalEntryLines.accountId), coaOrgScope(req) as any))
      .groupBy(
        chartOfAccounts.id,
        chartOfAccounts.code,
        chartOfAccounts.name,
        chartOfAccounts.type,
        chartOfAccounts.normalBalance,
        chartOfAccounts.balance,
      )
      .orderBy(asc(chartOfAccounts.code));

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to fetch ledger summary" });
  }
});

// ── GET /api/finance/ledger/account-entries ───────────────────────────────────
// Ledger entries for a single account: all posted JE lines with running balance.
// Query: accountId (required), dateFrom, dateTo, page, limit
router.get("/account-entries", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { accountId, dateFrom, dateTo } = req.query as Record<string, string>;
    if (!accountId || isNaN(parseInt(accountId))) {
      res.status(400).json({ success: false, error: "accountId is required" });
      return;
    }
    const accId = parseInt(accountId);
    const page  = Math.max(1, parseInt(String(req.query.page  ?? 1)));
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit ?? 100))));
    const offset = (page - 1) * limit;

    // Fetch the account (verify it exists and is in scope)
    const [account] = await db
      .select()
      .from(chartOfAccounts)
      .where(and(eq(chartOfAccounts.id, accId), coaOrgScope(req) as any))
      .limit(1);
    if (!account) {
      res.status(404).json({ success: false, error: "Account not found" });
      return;
    }

    // Build JE filters (posted only)
    const jeFilters: any[] = [
      eq(journalEntries.status, "posted"),
      orgScope(req),
    ];
    if (dateFrom) jeFilters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   jeFilters.push(lte(journalEntries.date, dateTo));

    // Compute net change from all posted lines for this account IN the range
    const [netRow] = await db
      .select({
        sumDebit:  sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
        sumCredit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntries.id, journalEntryLines.journalEntryId),
          ...jeFilters,
        ),
      )
      .where(eq(journalEntryLines.accountId, accId));

    const sumDebitInRange  = parseFloat(netRow?.sumDebit  ?? "0");
    const sumCreditInRange = parseFloat(netRow?.sumCredit ?? "0");
    const currentBalance   = parseFloat(account.balance ?? "0");

    const effect = (debit: number, credit: number) =>
      account.normalBalance === "Debit" ? debit - credit : credit - debit;
    const postedFilters = [eq(journalEntries.status, "posted"), orgScope(req)];
    const [allPosted] = await db.select({
      debit: sql<string>`coalesce(sum(${journalEntryLines.debit}), '0')`,
      credit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
    }).from(journalEntryLines)
      .innerJoin(journalEntries, and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...postedFilters))
      .where(eq(journalEntryLines.accountId, accId));
    const seededBalance = currentBalance - effect(Number(allPosted.debit), Number(allPosted.credit));
    let openingBalance = seededBalance;
    if (dateFrom) {
      const [beforeRange] = await db.select({
        debit: sql<string>`coalesce(sum(${journalEntryLines.debit}), '0')`,
        credit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
      }).from(journalEntryLines)
        .innerJoin(journalEntries, and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...postedFilters, sql`${journalEntries.date} < ${dateFrom}`))
        .where(eq(journalEntryLines.accountId, accId));
      openingBalance += effect(Number(beforeRange.debit), Number(beforeRange.credit));
    }

    // Count total lines
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
      )
      .where(eq(journalEntryLines.accountId, accId));

    // Fetch the page of lines
    const lines = await db
      .select({
        id:          journalEntryLines.id,
        date:        journalEntries.date,
        entryNumber: journalEntries.entryNumber,
        reference:   journalEntries.reference,
        memo:        journalEntries.memo,
        description: journalEntryLines.description,
        debit:       journalEntryLines.debit,
        credit:      journalEntryLines.credit,
        sequence:    journalEntryLines.sequence,
        jeId:        journalEntries.id,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
      )
      .where(eq(journalEntryLines.accountId, accId))
      .orderBy(asc(journalEntries.date), asc(journalEntries.id), asc(journalEntryLines.sequence), asc(journalEntryLines.id))
      .limit(limit)
      .offset(offset);

    // Compute running balance starting from opening
    let runningBalance = openingBalance;
    if (offset > 0) {
      // Get the net change of all lines BEFORE this page
      const previousLines = db
        .select({
          debit: journalEntryLines.debit,
          credit: journalEntryLines.credit,
        })
        .from(journalEntryLines)
        .innerJoin(
          journalEntries,
          and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
        )
        .where(eq(journalEntryLines.accountId, accId))
        .orderBy(asc(journalEntries.date), asc(journalEntries.id), asc(journalEntryLines.sequence), asc(journalEntryLines.id))
        .limit(offset).as("previous_lines");
      const [carryRow] = await db.select({
        debit: sql<string>`coalesce(sum(${previousLines.debit}), '0')`,
        credit: sql<string>`coalesce(sum(${previousLines.credit}), '0')`,
      }).from(previousLines);
      runningBalance += effect(Number(carryRow.debit), Number(carryRow.credit));
    }

    // Attach running balance to each line
    const linesWithBalance = lines.map((line) => {
      const d = parseFloat(line.debit  ?? "0");
      const c = parseFloat(line.credit ?? "0");
      if (account.normalBalance === "Debit") {
        runningBalance = runningBalance + d - c;
      } else {
        runningBalance = runningBalance + c - d;
      }
      return { ...line, runningBalance };
    });

    res.json({
      success: true,
      account,
      openingBalance,
      closingBalance: openingBalance + effect(sumDebitInRange, sumCreditInRange),
      totalDebitInRange:  sumDebitInRange,
      totalCreditInRange: sumCreditInRange,
      data:       linesWithBalance,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to fetch account ledger" });
  }
});

// ── GET /api/finance/ledger/journal-entries/:id ───────────────────────────────
router.get("/journal-entries/:id", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ success: false, error: "Invalid id" });
    return;
  }
  try {
    const je = await fetchJEWithLines(id);
    if (!je) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }
    // Scope check
    if (!inJournalScope(req, je)) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }
    res.json({ success: true, data: je });
  } catch {
    res.status(500).json({ success: false, error: "Failed to fetch journal entry" });
  }
});

// ── POST /api/finance/ledger/journal-entries ──────────────────────────────────
router.post("/journal-entries", requirePermission("finance", "create"), async (req: AuthRequest, res) => {
  const parsed = insertJournalEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ success: false, error: "Validation failed", details: parsed.error.issues });
    return;
  }

  const { date, reference, memo, lines } = parsed.data;
  const { orgId, userId } = req.user!;

  // Validate debit/credit amounts on each line
  for (const line of lines) {
    const d = parseFloat(line.debit  ?? "0");
    const c = parseFloat(line.credit ?? "0");
    if (d < 0 || c < 0) {
      res.status(422).json({ success: false, error: "Debit and credit amounts must be non-negative" });
      return;
    }
    if (d === 0 && c === 0) {
      res.status(422).json({ success: false, error: "Each line must have a non-zero debit or credit" });
      return;
    }
  }

  // Compute totals
  const totalDebit  = lines.reduce((s, l) => s + cents(l.debit ?? "0"), 0n);
  const totalCredit = lines.reduce((s, l) => s + cents(l.credit ?? "0"), 0n);

  try {
    await assertPostingDateOpen(req, date);
    const header = await db.transaction(async (tx) => {
      const accountIds = [...new Set(lines.map((line) => line.accountId))];
      const accounts = await tx.select({ id: chartOfAccounts.id }).from(chartOfAccounts)
        .where(and(inArray(chartOfAccounts.id, accountIds), coaOrgScope(req) as any, eq(chartOfAccounts.status, "active")));
      if (accounts.length !== accountIds.length) throw new Error("All lines must use active accounts in this company");
      const entryNumber = await nextJournalNumber(tx, orgId);
      const [created] = await tx.insert(journalEntries).values({
        orgId,
        branchId: req.user!.branchId ?? null,
        entryNumber,
        date,
        reference: reference ?? null,
        memo,
        status: "draft",
        totalDebit: formatCents(totalDebit),
        totalCredit: formatCents(totalCredit),
        createdBy: userId,
      }).returning();
      await tx.insert(journalEntryLines).values(lines.map((line, i) => ({
        journalEntryId: created.id,
        accountId: line.accountId,
        description: line.description ?? null,
        debit: line.debit ?? "0",
        credit: line.credit ?? "0",
        sequence: line.sequence ?? i,
      })));
      return created;
    });

    const full = await fetchJEWithLines(header.id);
    res.status(201).json({ success: true, data: full });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to create journal entry" });
  }
});

// ── PUT /api/finance/ledger/journal-entries/:id ───────────────────────────────
// Only draft entries may be edited.
router.put("/journal-entries/:id", requirePermission("finance", "edit"), async (req: AuthRequest, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ success: false, error: "Invalid id" });
    return;
  }

  const parsed = updateJournalEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ success: false, error: "Validation failed", details: parsed.error.issues });
    return;
  }

  try {
    const [existing] = await db.select().from(journalEntries).where(eq(journalEntries.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }

    if (!inJournalScope(req, existing)) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }
    if (existing.status !== "draft") {
      res.status(409).json({ success: false, error: `Cannot edit a ${existing.status} journal entry` });
      return;
    }

    const { date, reference, memo, lines } = parsed.data;
    try {
      await assertPostingDateOpen(req, date);
    } catch (error: any) {
      res.status(409).json({ success: false, error: error?.message ?? "The selected period is closed" });
      return;
    }

    // Validate lines
    for (const line of lines) {
      const d = parseFloat(line.debit  ?? "0");
      const c = parseFloat(line.credit ?? "0");
      if (d === 0 && c === 0) {
        res.status(422).json({ success: false, error: "Each line must have a non-zero debit or credit" });
        return;
      }
    }

    const totalDebit  = lines.reduce((s, l) => s + cents(l.debit ?? "0"), 0n);
    const totalCredit = lines.reduce((s, l) => s + cents(l.credit ?? "0"), 0n);

    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(journalEntries)
        .where(eq(journalEntries.id, id)).for("update").limit(1);
      if (!locked || locked.status !== "draft" || !inJournalScope(req, locked))
        throw new Error("Journal entry is no longer an editable draft");
      const accountIds = [...new Set(lines.map((line) => line.accountId))];
      const accounts = await tx.select({ id: chartOfAccounts.id }).from(chartOfAccounts)
        .where(and(inArray(chartOfAccounts.id, accountIds), coaOrgScope(req) as any, eq(chartOfAccounts.status, "active")));
      if (accounts.length !== accountIds.length) throw new Error("All lines must use active accounts in this company");
      await tx.delete(journalEntryLines).where(eq(journalEntryLines.journalEntryId, id));
      await tx.update(journalEntries).set({
        date,
        reference: reference ?? null,
        memo,
        totalDebit: formatCents(totalDebit),
        totalCredit: formatCents(totalCredit),
        updatedAt: new Date(),
      }).where(eq(journalEntries.id, id));
      await tx.insert(journalEntryLines).values(lines.map((line, i) => ({
        journalEntryId: id,
        accountId: line.accountId,
        description: line.description ?? null,
        debit: line.debit ?? "0",
        credit: line.credit ?? "0",
        sequence: line.sequence ?? i,
      })));
    });

    const full = await fetchJEWithLines(id);
    res.json({ success: true, data: full });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to update journal entry" });
  }
});

// ── POST /api/finance/ledger/journal-entries/:id/post ────────────────────────
// Posts a draft journal entry: validates balance, marks posted, updates account balances.
router.post("/journal-entries/:id/post", requirePermission("finance", "edit"), async (req: AuthRequest, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ success: false, error: "Invalid id" });
    return;
  }

  try {
    const [existing] = await db.select().from(journalEntries).where(eq(journalEntries.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }

    if (!inJournalScope(req, existing)) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }
    if (existing.status !== "draft") {
      res.status(409).json({ success: false, error: `Entry is already ${existing.status}` });
      return;
    }
    try {
      await assertPostingDateOpen(req, existing.date);
    } catch (error: any) {
      res.status(409).json({ success: false, error: error?.message ?? "The selected period is closed" });
      return;
    }

    await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(journalEntries)
        .where(eq(journalEntries.id, id)).for("update").limit(1);
      if (!locked || locked.status !== "draft") throw new Error("Entry is no longer a draft");
      const [period] = await tx.select({ status: financialPeriods.status })
        .from(financialPeriods)
        .where(and(
          req.user!.orgId === null ? isNull(financialPeriods.orgId) : eq(financialPeriods.orgId, req.user!.orgId),
          lte(financialPeriods.startDate, locked.date),
          gte(financialPeriods.endDate, locked.date),
        )).orderBy(desc(financialPeriods.id)).for("share").limit(1);
      if (period && period.status !== "open") throw new Error("The posting period is closed");
      const lines = await tx.select().from(journalEntryLines)
        .where(eq(journalEntryLines.journalEntryId, id));
      if (lines.length < 2) throw new Error("A journal entry must have at least 2 lines");
      let debits = 0n;
      let credits = 0n;
      for (const line of lines) {
        const debit = cents(line.debit), credit = cents(line.credit);
        if ((debit > 0n) === (credit > 0n)) throw new Error("Each line needs one positive debit or credit");
        debits += debit;
        credits += credit;
        const [account] = await tx.select({ id: chartOfAccounts.id, normalBalance: chartOfAccounts.normalBalance })
          .from(chartOfAccounts)
          .where(and(eq(chartOfAccounts.id, line.accountId), eq(chartOfAccounts.status, "active"), coaOrgScope(req) as any))
          .limit(1);
        if (!account) throw new Error("All lines must use active accounts in this company");
        const change = account.normalBalance === "Debit" ? debit - credit : credit - debit;
        await tx.update(chartOfAccounts)
          .set({ balance: sql`${chartOfAccounts.balance} + ${Number(change) / 100}`, updatedAt: new Date() })
          .where(eq(chartOfAccounts.id, account.id));
      }
      if (debits !== credits) throw new Error("Debits and credits must balance exactly");
      await tx.update(journalEntries).set({ status: "posted", totalDebit: formatCents(debits), totalCredit: formatCents(credits), updatedAt: new Date() })
        .where(and(eq(journalEntries.id, id), eq(journalEntries.status, "draft")));
      await tx.insert(auditLogs).values({
        orgId: req.user!.orgId,
        userId: req.user!.userId,
        userEmail: req.user!.email,
        userName: req.user!.email,
        module: "finance",
        action: "post",
        entityType: "journal_entry",
        entityId: id,
        description: `Posted ${locked.entryNumber}`,
      });
    });

    const full = await fetchJEWithLines(id);
    res.json({ success: true, data: full });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to post journal entry" });
  }
});

// ── GET /api/finance/ledger/trial-balance ─────────────────────────────────────
// Returns every active account with its debit/credit column amounts.
// Optional date range filters against posted JE lines; without a range the
// account's running balance (updated on post) is used directly.
// Query: dateFrom, dateTo
router.get("/trial-balance", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { dateFrom, dateTo } = req.query as Record<string, string>;

    // Fetch all active accounts in scope
    const allAccounts = await db
      .select()
      .from(chartOfAccounts)
      .where(
        and(
          coaOrgScope(req) as any,
          eq(chartOfAccounts.status, "active"),
        ),
      )
      .orderBy(asc(chartOfAccounts.code));

    // Build JE filters for posted entries in optional date range
    const jeFilters: any[] = [eq(journalEntries.status, "posted"), orgScope(req)];
    if (dateFrom) jeFilters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   jeFilters.push(lte(journalEntries.date, dateTo));

    // Aggregate posted line totals per account
    const lineAggs = await db
      .select({
        accountId:   journalEntryLines.accountId,
        totalDebit:  sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
        totalCredit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
      )
      .groupBy(journalEntryLines.accountId);

    const aggMap = new Map(lineAggs.map((r) => [r.accountId, r]));
    const hasDateFilter = !!(dateFrom || dateTo);

    const rows = allAccounts.map((acc) => {
      const agg = aggMap.get(acc.id);
      const totalDebit  = parseFloat(agg?.totalDebit  ?? "0");
      const totalCredit = parseFloat(agg?.totalCredit ?? "0");

      // Balance for the period: computed from lines if date-filtered, else use stored balance
      const balance = hasDateFilter
        ? acc.normalBalance === "Debit"
          ? totalDebit  - totalCredit
          : totalCredit - totalDebit
        : parseFloat(acc.balance ?? "0");

      // Assign to debit/credit column based on normal balance and sign
      let debitBalance = 0;
      let creditBalance = 0;
      if (acc.normalBalance === "Debit") {
        if (balance >= 0) debitBalance  = balance;
        else              creditBalance = Math.abs(balance);
      } else {
        if (balance >= 0) creditBalance = balance;
        else              debitBalance  = Math.abs(balance);
      }

      return {
        accountId:     acc.id,
        accountCode:   acc.code,
        accountName:   acc.name,
        accountType:   acc.type,
        normalBalance: acc.normalBalance,
        debitBalance:  debitBalance.toFixed(2),
        creditBalance: creditBalance.toFixed(2),
      };
    });

    // Only show accounts with a non-zero balance in the report period
    const nonZero = rows.filter(
      (r) => parseFloat(r.debitBalance) !== 0 || parseFloat(r.creditBalance) !== 0,
    );

    const totalDebitCol  = nonZero.reduce((s, r) => s + parseFloat(r.debitBalance),  0);
    const totalCreditCol = nonZero.reduce((s, r) => s + parseFloat(r.creditBalance), 0);
    const balanced = Math.abs(totalDebitCol - totalCreditCol) < 0.01;

    res.json({
      success: true,
      data:        nonZero,
      totalDebit:  totalDebitCol.toFixed(2),
      totalCredit: totalCreditCol.toFixed(2),
      balanced,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to generate trial balance" });
  }
});

// ── GET /api/finance/ledger/profit-loss ───────────────────────────────────────
// Aggregates Income and Expense account activity from posted JEs.
// Query: dateFrom, dateTo
router.get("/profit-loss", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { dateFrom, dateTo } = req.query as Record<string, string>;

    const jeFilters: any[] = [eq(journalEntries.status, "posted"), orgScope(req)];
    if (dateFrom) jeFilters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   jeFilters.push(lte(journalEntries.date, dateTo));

    const rows = await db
      .select({
        accountId:     chartOfAccounts.id,
        accountCode:   chartOfAccounts.code,
        accountName:   chartOfAccounts.name,
        accountType:   chartOfAccounts.type,
        normalBalance: chartOfAccounts.normalBalance,
        totalDebit:    sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
        totalCredit:   sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
      )
      .innerJoin(
        chartOfAccounts,
        and(
          eq(chartOfAccounts.id, journalEntryLines.accountId),
          coaOrgScope(req) as any,
          inArray(chartOfAccounts.type, ["Income", "Expense"]),
        ),
      )
      .groupBy(
        chartOfAccounts.id,
        chartOfAccounts.code,
        chartOfAccounts.name,
        chartOfAccounts.type,
        chartOfAccounts.normalBalance,
      )
      .orderBy(asc(chartOfAccounts.code));

    const income = rows
      .filter((r) => r.accountType === "Income")
      .map((r) => ({
        accountId:   r.accountId,
        accountCode: r.accountCode,
        accountName: r.accountName,
        // Credit-normal: net = credit - debit
        amount: (parseFloat(r.totalCredit) - parseFloat(r.totalDebit)).toFixed(2),
      }));

    const expenses = rows
      .filter((r) => r.accountType === "Expense")
      .map((r) => ({
        accountId:   r.accountId,
        accountCode: r.accountCode,
        accountName: r.accountName,
        // Debit-normal: net = debit - credit
        amount: (parseFloat(r.totalDebit) - parseFloat(r.totalCredit)).toFixed(2),
      }));

    const totalIncome   = income.reduce((s, r) => s + parseFloat(r.amount), 0);
    const totalExpenses = expenses.reduce((s, r) => s + parseFloat(r.amount), 0);
    const netProfit     = totalIncome - totalExpenses;

    res.json({
      success: true,
      data: { income, expenses },
      totalIncome:   totalIncome.toFixed(2),
      totalExpenses: totalExpenses.toFixed(2),
      netProfit:     netProfit.toFixed(2),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to generate P&L" });
  }
});

// ── GET /api/finance/ledger/balance-sheet ─────────────────────────────────────
// Groups all active accounts into Assets / Liabilities / Equity.
// Net Income (Income – Expense balances) is included as a current-period equity component.
// Query: asOf (ISO date) — if omitted, uses stored `balance` on each account.
router.get("/balance-sheet", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { asOf } = req.query as Record<string, string>;

    const allAccounts = await db
      .select()
      .from(chartOfAccounts)
      .where(and(coaOrgScope(req) as any, eq(chartOfAccounts.status, "active")))
      .orderBy(asc(chartOfAccounts.code));

    // Build a balance map: accountId → numeric balance
    let balanceMap: Map<number, number>;

    if (asOf) {
      // Aggregate all posted JEs from inception through asOf date
      const lineAggs = await db
        .select({
          accountId:   journalEntryLines.accountId,
          totalDebit:  sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
          totalCredit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
        })
        .from(journalEntryLines)
        .innerJoin(
          journalEntries,
          and(
            eq(journalEntries.id, journalEntryLines.journalEntryId),
            eq(journalEntries.status, "posted"),
            orgScope(req),
            lte(journalEntries.date, asOf),
          ),
        )
        .groupBy(journalEntryLines.accountId);

      const aggById = new Map(lineAggs.map((r) => [r.accountId, r]));
      balanceMap = new Map(
        allAccounts.map((acc) => {
          const agg = aggById.get(acc.id);
          const d   = parseFloat(agg?.totalDebit  ?? "0");
          const c   = parseFloat(agg?.totalCredit ?? "0");
          return [acc.id, acc.normalBalance === "Debit" ? d - c : c - d];
        }),
      );
    } else {
      balanceMap = new Map(allAccounts.map((acc) => [acc.id, parseFloat(acc.balance ?? "0")]));
    }

    const bal = (id: number) => balanceMap.get(id) ?? 0;

    const toRow = (acc: typeof allAccounts[0]) => ({
      accountId:   acc.id,
      accountCode: acc.code,
      accountName: acc.name,
      balance:     bal(acc.id).toFixed(2),
    });

    const assets      = allAccounts.filter((a) => a.type === "Asset").map(toRow);
    const liabilities = allAccounts.filter((a) => a.type === "Liability").map(toRow);
    const equity      = allAccounts.filter((a) => a.type === "Equity").map(toRow);

    // Net Income = sum(Income balances) – sum(Expense balances)
    const netIncome = allAccounts.reduce((sum, a) => {
      if (a.type === "Income")  return sum + bal(a.id);
      if (a.type === "Expense") return sum - bal(a.id);
      return sum;
    }, 0);

    const totalAssets      = assets.reduce((s, r) => s + parseFloat(r.balance), 0);
    const totalLiabilities = liabilities.reduce((s, r) => s + parseFloat(r.balance), 0);
    const totalEquity      = equity.reduce((s, r) => s + parseFloat(r.balance), 0) + netIncome;
    const balanced         = Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 0.01;

    res.json({
      success: true,
      data: { assets, liabilities, equity },
      netIncome:               netIncome.toFixed(2),
      totalAssets:             totalAssets.toFixed(2),
      totalLiabilities:        totalLiabilities.toFixed(2),
      totalEquity:             totalEquity.toFixed(2),
      totalLiabilitiesEquity:  (totalLiabilities + totalEquity).toFixed(2),
      balanced,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to generate balance sheet" });
  }
});

// ── GET /api/finance/ledger/cash-flow ─────────────────────────────────────────
// Indirect-method cash flow statement.  Accounts are classified into
// operating / investing / financing using account type + name keywords.
// Query: dateFrom, dateTo
router.get("/cash-flow", requirePermission("finance", "view"), async (req: AuthRequest, res) => {
  try {
    const { dateFrom, dateTo } = req.query as Record<string, string>;

    const allAccounts = await db
      .select()
      .from(chartOfAccounts)
      .where(and(coaOrgScope(req) as any, eq(chartOfAccounts.status, "active")))
      .orderBy(asc(chartOfAccounts.code));

    const jeFilters: any[] = [eq(journalEntries.status, "posted"), orgScope(req)];
    if (dateFrom) jeFilters.push(gte(journalEntries.date, dateFrom));
    if (dateTo)   jeFilters.push(lte(journalEntries.date, dateTo));

    const lineAggs = await db
      .select({
        accountId:   journalEntryLines.accountId,
        totalDebit:  sql<string>`coalesce(sum(${journalEntryLines.debit}),  '0')`,
        totalCredit: sql<string>`coalesce(sum(${journalEntryLines.credit}), '0')`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(eq(journalEntries.id, journalEntryLines.journalEntryId), ...jeFilters),
      )
      .groupBy(journalEntryLines.accountId);

    const aggMap = new Map(lineAggs.map((r) => [r.accountId, r]));

    /** Net movement in the normal-balance direction for the period. */
    function netMovement(acc: typeof allAccounts[0]): number {
      const agg = aggMap.get(acc.id);
      const d = parseFloat(agg?.totalDebit  ?? "0");
      const c = parseFloat(agg?.totalCredit ?? "0");
      return acc.normalBalance === "Debit" ? d - c : c - d;
    }

    type CfCategory = "cash" | "op_asset" | "invest_asset" | "op_liability" | "fin_liability" | "equity" | "income" | "expense";

    function classify(acc: typeof allAccounts[0]): CfCategory {
      const n = acc.name.toLowerCase();
      if (acc.type === "Asset") {
        if (n.includes("cash") || n.includes("bank") || n.includes("petty")) return "cash";
        if (n.includes("property") || n.includes("plant") || n.includes("equipment") ||
            n.includes("pp&e") || n.includes("depreciation") || n.includes("intangible") ||
            n.includes("investment") || n.includes("long-term") || n.includes("goodwill"))
          return "invest_asset";
        return "op_asset";
      }
      if (acc.type === "Liability") {
        if (n.includes("long-term") || n.includes("debt") || n.includes("loan") ||
            n.includes("bond") || n.includes("mortgage") || n.includes("debenture") ||
            n.includes("notes payable") || n.includes("credit facility"))
          return "fin_liability";
        return "op_liability";
      }
      if (acc.type === "Equity")  return "equity";
      if (acc.type === "Income")  return "income";
      if (acc.type === "Expense") return "expense";
      return "op_asset";
    }

    const classified = allAccounts
      .map((acc) => ({ acc, cat: classify(acc), mv: netMovement(acc) }))
      .filter((x) => Math.abs(x.mv) > 0.005);

    // ── Net Income ────────────────────────────────────────────────────────────
    const totalIncome  = classified.filter((x) => x.cat === "income").reduce((s, x) => s + x.mv, 0);
    const totalExpense = classified.filter((x) => x.cat === "expense").reduce((s, x) => s + x.mv, 0);
    const netIncome    = totalIncome - totalExpense;

    // ── Depreciation / amortisation add-back ─────────────────────────────────
    const depreciation = classified
      .filter((x) => {
        const n = x.acc.name.toLowerCase();
        return x.cat === "expense" && (n.includes("depreciation") || n.includes("amortization") || n.includes("amortisation"));
      })
      .map((x) => ({ accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name, amount: x.mv.toFixed(2) }));
    const totalDepreciation = depreciation.reduce((s, x) => s + parseFloat(x.amount), 0);

    // ── Working-capital changes ───────────────────────────────────────────────
    // Increase in operating asset → uses cash → negative
    const wcAssets = classified.filter((x) => x.cat === "op_asset").map((x) => ({
      accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name,
      amount: (-x.mv).toFixed(2),
    }));
    // Increase in operating liability → provides cash → positive
    const wcLiabilities = classified.filter((x) => x.cat === "op_liability").map((x) => ({
      accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name,
      amount: x.mv.toFixed(2),
    }));
    const totalWC = wcAssets.reduce((s, x) => s + parseFloat(x.amount), 0)
                  + wcLiabilities.reduce((s, x) => s + parseFloat(x.amount), 0);

    const netOperating = netIncome + totalDepreciation + totalWC;

    // ── Investing activities ──────────────────────────────────────────────────
    // Increase in investing asset → outflow → negative
    const investItems = classified.filter((x) => x.cat === "invest_asset").map((x) => ({
      accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name,
      amount: (-x.mv).toFixed(2),
    }));
    const netInvesting = investItems.reduce((s, x) => s + parseFloat(x.amount), 0);

    // ── Financing activities ──────────────────────────────────────────────────
    // Increase in financing liability OR equity → inflow → positive
    const finItems = [
      ...classified.filter((x) => x.cat === "fin_liability").map((x) => ({
        accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name,
        amount: x.mv.toFixed(2),
      })),
      ...classified.filter((x) => x.cat === "equity").map((x) => ({
        accountId: x.acc.id, accountCode: x.acc.code, accountName: x.acc.name,
        amount: x.mv.toFixed(2),
      })),
    ];
    const netFinancing = finItems.reduce((s, x) => s + parseFloat(x.amount), 0);

    // ── Cash position ─────────────────────────────────────────────────────────
    const netCashChange = netOperating + netInvesting + netFinancing;
    const closingCash   = allAccounts
      .filter((a) => classify(a) === "cash")
      .reduce((s, a) => s + parseFloat(a.balance ?? "0"), 0);
    const openingCash = closingCash - netCashChange;   // simplified (current – period change)

    res.json({
      success: true,
      operating: {
        netIncome:   netIncome.toFixed(2),
        depreciation,
        wcAssets,
        wcLiabilities,
        total:       netOperating.toFixed(2),
      },
      investing: { items: investItems,  total: netInvesting.toFixed(2) },
      financing: { items: finItems,     total: netFinancing.toFixed(2) },
      netCashChange: netCashChange.toFixed(2),
      openingCash:   openingCash.toFixed(2),
      closingCash:   closingCash.toFixed(2),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: "Failed to generate cash flow statement" });
  }
});

// ── DELETE /api/finance/ledger/journal-entries/:id ────────────────────────────
// Only draft entries may be deleted.
router.delete("/journal-entries/:id", requirePermission("finance", "delete"), async (req: AuthRequest, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ success: false, error: "Invalid id" });
    return;
  }

  try {
    const [existing] = await db.select().from(journalEntries).where(eq(journalEntries.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }

    if (!inJournalScope(req, existing)) {
      res.status(404).json({ success: false, error: "Journal entry not found" });
      return;
    }
    if (existing.status !== "draft") {
      res.status(409).json({ success: false, error: `Cannot delete a ${existing.status} journal entry` });
      return;
    }

    // Lines are deleted via cascade
    await db.delete(journalEntries).where(eq(journalEntries.id, id));
    res.json({ success: true, data: { id } });
  } catch {
    res.status(500).json({ success: false, error: "Failed to delete journal entry" });
  }
});

export default router;
