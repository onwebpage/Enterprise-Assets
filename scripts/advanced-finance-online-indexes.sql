-- Run separately during a maintenance window if legacy GL reporting needs these indexes.
-- CONCURRENTLY avoids blocking writes to existing tables.
CREATE INDEX CONCURRENTLY IF NOT EXISTS journal_entries_finance_report_idx ON journal_entries(org_id, status, date, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS journal_entry_lines_finance_account_idx ON journal_entry_lines(account_id, journal_entry_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS financial_periods_finance_date_idx ON financial_periods(org_id, start_date, end_date);
