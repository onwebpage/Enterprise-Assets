import test from "node:test";
import assert from "node:assert/strict";
import { extractInvoiceText } from "./invoiceText";

test("extracts labeled digital invoice fields and balances tax", () => {
  const value = extractInvoiceText("Invoice No: AC-42\nInvoice Date: 2026-03-02\nDue Date: 2026-04-01\nSubtotal: INR 1,250.00\nGST: 225.00\nGrand Total: INR 1,475.00");
  assert.equal(value.valid, true);
  assert.equal(value.billNumber, "AC-42");
  assert.equal(value.totalAmount, "1475.00");
});
test("flags inconsistent and ambiguous documents for review", () => {
  const value = extractInvoiceText("Bill No: B-8\nBill Date: 31/02/2026\nSubtotal: 100.00\nTotal: 200.00");
  assert.equal(value.valid, false);
  assert.ok(value.issues.some(issue => issue.includes("date")));
  assert.ok(value.issues.some(issue => issue.includes("does not equal")));
});
