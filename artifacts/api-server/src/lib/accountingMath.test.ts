import test from "node:test";
import assert from "node:assert/strict";
import {
  cents,
  convertedCents,
  formatCents,
  journalTotals,
  nextAccrualDate,
  yearEndLines,
} from "./accountingMath";

test("journal totals use exact cents and require balanced one-sided lines", () => {
  assert.deepEqual(
    journalTotals([
      {
        debit: "0.10",
        credit: "0",
        transactionAmount: "0.10",
        exchangeRate: "1",
      },
      {
        debit: "0.20",
        credit: "0",
        transactionAmount: "0.20",
        exchangeRate: "1",
      },
      {
        debit: "0",
        credit: "0.30",
        transactionAmount: "0.30",
        exchangeRate: "1",
      },
    ]),
    { debit: 30n, credit: 30n },
  );
  assert.equal(cents("999999.99"), 99999999n);
  assert.equal(convertedCents("0.05", "1.1"), 6n);
  assert.equal(convertedCents("90071992547409.91", "1"), 9007199254740991n);
  assert.equal(formatCents(123456789012345678n), "1234567890123456.78");
  assert.throws(
    () =>
      journalTotals([
        { debit: "1", credit: "0", transactionAmount: "1", exchangeRate: "1" },
        {
          debit: "0",
          credit: "0.99",
          transactionAmount: "0.99",
          exchangeRate: "1",
        },
      ]),
    /balance/,
  );
  assert.throws(
    () =>
      journalTotals([
        { debit: "1", credit: "1", transactionAmount: "2", exchangeRate: "1" },
        { debit: "0", credit: "2", transactionAmount: "2", exchangeRate: "1" },
      ]),
    /one positive side/,
  );
});

test("year-end closing balances profit and loss against retained earnings", () => {
  const lines = yearEndLines(
    [
      { id: 10, code: "4000", name: "Revenue", debit: "0", credit: "100.01" },
      { id: 20, code: "5000", name: "Expense", debit: "40.00", credit: "0" },
    ],
    30,
    "INR",
  );
  assert.deepEqual(journalTotals(lines), { debit: 10001n, credit: 10001n });
  assert.deepEqual(
    lines.map((x) => [x.accountId, x.debit, x.credit]),
    [
      [10, "100.01", "0"],
      [20, "0", "40.00"],
      [30, "0", "60.01"],
    ],
  );
});

test("accrual recurrence keeps its original day after February", () => {
  assert.equal(nextAccrualDate("2026-01-31", "2026-01-31", 1), "2026-02-28");
  assert.equal(nextAccrualDate("2026-02-28", "2026-01-31", 1), "2026-03-31");
  assert.equal(nextAccrualDate("2026-01-31", "2026-01-31", 3), "2026-04-30");
});
