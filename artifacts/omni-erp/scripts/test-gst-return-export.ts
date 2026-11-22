import assert from "node:assert/strict";
import { buildGstr1, buildGstr3b, gstr1ApiVersionForPeriod, validateGstnRequestSchema, type GstManualReturnEntry } from "../../api-server/src/lib/gstReturnExport";

const base = {
  id: 1, invoiceNumber: "INV-001", invoiceType: "B2B", supplyType: "regular", issueDate: "2026-10-12",
  placeOfSupply: "27", totalTaxable: "1000.00", cgstAmount: "0.00", sgstAmount: "0.00", igstAmount: "180.00",
  cessAmount: "0.00", totalAmount: "1180.00", status: "acknowledged", buyerGstin: "27ABCDE1234F1Z5",
  lines: [{ description: "Goods", taxableAmount: "1000.00", cgstRate: "0", cgstAmount: "0", sgstRate: "0", sgstAmount: "0", igstRate: "18", igstAmount: "180", cessRate: "0", cessAmount: "0" }],
};

const b2b = buildGstr1("29ABCDE1234F1Z5", "2026-10", [base]);
assert.equal(b2b.problems.filter((item) => item.severity === "error").length, 0);
assert.equal(b2b.payload.fp, "102026");
assert.equal(b2b.payload.b2b[0].inv[0].itms[0].itm_det.iamt, 180);
console.log("PASS GSTR-1 B2B, period formatting, and line GST");

const b2cSmallInvoice = { ...base, id: 2, invoiceNumber: "POS-1", invoiceType: "B2C", buyerGstin: null, totalAmount: "1180.00" };
const b2cSmall = buildGstr1("29ABCDE1234F1Z5", "2026-10", [b2cSmallInvoice]);
assert.equal(b2cSmall.payload.b2cs.length, 1);
assert.equal(b2cSmall.payload.b2cs[0].sply_ty, "INTER");

const b2cLargeInvoice = { ...b2cSmallInvoice, id: 3, invoiceNumber: "POS-2", totalAmount: "118000.00", totalTaxable: "100000.00", lines: [{ ...base.lines[0], taxableAmount: "100000.00", igstAmount: "18000.00" }], igstAmount: "18000.00" };
const b2cLarge = buildGstr1("29ABCDE1234F1Z5", "2026-10", [b2cLargeInvoice]);
assert.equal(b2cLarge.payload.b2cl[0].inv[0].inum, "POS-2");
console.log("PASS GSTR-1 B2C small and large classification");

const exportInvoice = { ...base, id: 4, invoiceNumber: "EXP-1", invoiceType: "EXPORT", placeOfSupply: "96", buyerGstin: null, igstAmount: "0", totalAmount: "1000", lines: [{ ...base.lines[0], igstRate: "0", igstAmount: "0" }] };
const exports = buildGstr1("29ABCDE1234F1Z5", "2026-10", [exportInvoice]);
assert.equal(exports.payload.exp[0].exp_typ, "WOPAY");
console.log("PASS GSTR-1 export classification");

const note: GstManualReturnEntry = {
  id: 101, entryType: "credit_note", invoiceNumber: "CN-001", invoiceDate: "2026-10-20", partyGstin: "27ABCDE1234F1Z5",
  placeOfSupply: "27", taxRate: "18", cessRate: "0", taxableValue: "100.00", cgstAmount: "9.00", sgstAmount: "9.00",
  igstAmount: "0.00", cessAmount: "0.00", originalInvoiceNumber: "INV-OLD", originalInvoiceDate: "2026-09-12", originalPeriod: "2026-09",
};
const creditNote = buildGstr1("29ABCDE1234F1Z5", "2026-10", [], [note]);
assert.equal(creditNote.payload.cdnr[0].nt[0].ntty, "C");
assert.deepEqual(validateGstnRequestSchema("gstr1", "v5.0", creditNote.payload), []);
const amendment = buildGstr1("29ABCDE1234F1Z5", "2026-10", [], [{ ...base, id: 102, entryType: "amendment_b2b", invoiceNumber: "INV-001-R1", invoiceDate: "2026-10-19", partyGstin: "27ABCDE1234F1Z5", originalInvoiceNumber: "INV-001", originalInvoiceDate: "2026-09-12", originalPeriod: "2026-09", taxRate: "18", cessRate: "0", taxableValue: "1000", cgstAmount: "0", sgstAmount: "0", igstAmount: "180", cessAmount: "0" }]);
assert.equal(amendment.payload.b2ba[0].inv[0].oinum, "INV-001");
assert.deepEqual(validateGstnRequestSchema("gstr1", "v5.0", amendment.payload), []);
console.log("PASS GSTR-1 registered credit note and B2B amendment match the official v5.0 request schema");

const invalid = buildGstr1("bad", "2026-10", [{ ...base, buyerGstin: "bad" }]);
assert(invalid.problems.some((item) => item.code === "invalid_org_gstin"));
assert(invalid.problems.some((item) => item.code === "invalid_recipient_gstin"));
const mismatch = buildGstr1("29ABCDE1234F1Z5", "2026-10", [{ ...base, lines: [{ ...base.lines[0], igstAmount: "10" }] }]);
assert(mismatch.problems.some((item) => item.code === "tax_calculation_mismatch"));
console.log("PASS invalid GSTIN and inconsistent tax calculations block export");

const threeB = buildGstr3b("29ABCDE1234F1Z5", "2026-10", [base], 0, 0);
assert.equal(threeB.payload.ret_period, "102026");
assert.equal(threeB.payload.sup_details.osup_det.iamt, 180);
assert.equal(threeB.problems.filter((item) => item.severity === "error").length, 0);
const missingItc = buildGstr3b("29ABCDE1234F1Z5", "2026-10", [base], 1, 1);
assert(missingItc.problems.some((item) => item.code === "purchase_tax_components_missing"));
console.log("PASS GSTR-3B outward totals and missing purchase split validation");
assert.equal(gstr1ApiVersionForPeriod("2026-10"), "v5.0");
assert.equal(gstr1ApiVersionForPeriod("2025-10"), "v4.1");
assert.equal(gstr1ApiVersionForPeriod("2024-10"), "v4.0");
assert.deepEqual(validateGstnRequestSchema("gstr1", "v5.0", b2b.payload), []);
assert.deepEqual(validateGstnRequestSchema("gstr3b", "v7.1", threeB.payload), []);
console.log("PASS period-specific GSTR-1 API schema version selection");
