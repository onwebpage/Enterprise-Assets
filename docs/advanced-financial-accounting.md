# Advanced financial accounting

The Finance page now has an **Advanced Accounting** tab. The existing GL, AR, AP, intercompany, currency, and closing screens remain available.

## Setup and data preservation

The API applies [`setup-advanced-financial-accounting.sql`](../scripts/setup-advanced-financial-accounting.sql) at startup. It creates new ledger, entry, accrual, and consolidation tables. It does not delete or rewrite existing users, organizations, journal entries, or balances. Posted advanced entries and their lines are protected from SQL updates and deletion; corrections use reversal entries. The optional indexes for existing GL tables are in [`advanced-finance-online-indexes.sql`](../scripts/advanced-finance-online-indexes.sql) and must be run separately because concurrent index creation cannot run inside the startup migration.

Before deploying, take a database backup and verify the active database connection. Do not run `drizzle-kit push --force` for this change. After deployment, compare counts of `users`, `journal_entries`, and `journal_entry_lines` with the predeployment counts, then verify that the new tables exist. Existing records are included in advanced reports through a read-only union, so no historical backfill changes them.

## Ledger workflow

1. Create a primary ledger for the company using its functional currency, then add any parallel GAAP ledgers with the same currency. Each ledger report includes existing posted GL entries plus that ledger's own posted adjustments.
2. Create an adjustment with at least two lines. Each line has one positive side. Debit and credit totals must match exactly to the cent. Foreign transaction amounts require an exchange rate that converts to the ledger amount.
3. If the ledger requires approval, a different finance user approves the draft. A finance editor then posts it. Posting checks active company accounts, balance, and an open period in one database transaction. Posted entries are immutable; reverse and approve a new entry to correct one.
4. Review the ledger-specific trial balance, universal journal, income, expense, and balance-sheet checks. The universal journal is paginated. The legacy GL screen continues to report legacy GL balances, while the Advanced Accounting tab reports ledger-specific adjustments as well.

## Accruals, consolidation, and close

Accrual rules create due monthly or quarterly journal drafts in a batch through a selected date. Each generated draft follows the same approval and posting workflow. Running the batch again is idempotent for already generated periods. Consolidation captures a balanced group trial-balance snapshot for companies in one tenant. The user must have finance view permission in every company. Companies must use the same functional currency and ledger code; unresolved intercompany transactions block the snapshot. Existing intercompany elimination and currency revaluation remain in their Finance tabs and flow into the universal journal as posted GL entries.

The close monitor shows pending entries, unresolved intercompany transactions, draft revaluations, due accrual rules, and period statuses. Closing a period now checks pending advanced entries and unresolved intercompany or revaluation work. For a year-end period with parallel-ledger activity, prepare a year-end draft per ledger, approve and post it, then close the period. The legacy year-end action is limited to periods without advanced postings.

## Current limits

AR and AP documents have configurable account mappings, exact-cent journal creation, immutable source links, and a posting queue as described in [Advanced AP/AR](advanced-ap-ar.md). Legacy document creation remains a separate path and must be reviewed in the queue; it is not automatic real-time journal posting. Accrual generation runs when invoked from the Finance tab; it is not a scheduled background job. Group consolidation requires a common functional currency and previously eliminated intercompany transactions. A production or staging database workflow test remains required before rollout.
