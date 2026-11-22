import Ajv, { type ValidateFunction } from "ajv";
import gstr1V5Schema from "../schemas/gstn/gstr1-v5.0-request.schema.json";
import gstr1V41Schema from "../schemas/gstn/gstr1-4.1-request.schema.json";
import gstr1V40Schema from "../schemas/gstn/gstr1-4.0-request.schema.json";
import gstr3bV71Schema from "../schemas/gstn/gstr3b-v7.1-request.schema.json";

export function gstr1ApiVersionForPeriod(period: string) {
  if (period >= "2026-03") return "v5.0";
  if (period >= "2025-05") return "v4.1";
  return "v4.0";
}

export const GSTN_GSTR3B_API_VERSION = "v7.1";
export const GSTN_GSTR3B_API_STATUS = "Draft";

const schemaValidator = new Ajv({ allErrors: true, strict: false });
const gstnRequestValidators: Record<string, ValidateFunction> = {
  "gstr1:v5.0": schemaValidator.compile(gstr1V5Schema),
  "gstr1:v4.1": schemaValidator.compile(gstr1V41Schema),
  "gstr1:v4.0": schemaValidator.compile(gstr1V40Schema),
  "gstr3b:v7.1": schemaValidator.compile(gstr3bV71Schema),
};

export function gstnSchemaStatus(returnType: "gstr1" | "gstr3b") {
  return returnType === "gstr3b" ? GSTN_GSTR3B_API_STATUS : "Final";
}

export function validateGstnRequestSchema(returnType: "gstr1" | "gstr3b", version: string, payload: unknown) {
  const validator = gstnRequestValidators[`${returnType}:${version}`];
  if (!validator) return [{ code: "unsupported_schema", message: `No pinned GSTN request schema is available for ${returnType.toUpperCase()} ${version}.` }];
  if (validator(payload)) return [];
  return (validator.errors ?? []).map((error) => ({
    code: "gstn_schema_validation",
    message: `${error.instancePath || "/"} ${error.message ?? "does not match the GSTN request schema"}${error.params && Object.keys(error.params).length ? ` (${JSON.stringify(error.params)})` : ""}`,
  }));
}

export type GstExportLine = {
  description: string;
  taxableAmount: string;
  cgstRate: string;
  cgstAmount: string;
  sgstRate: string;
  sgstAmount: string;
  igstRate: string;
  igstAmount: string;
  cessRate: string;
  cessAmount: string;
};

export type GstExportInvoice = {
  id: number;
  invoiceNumber: string;
  invoiceType: string;
  supplyType: string;
  issueDate: string;
  placeOfSupply: string | null;
  totalTaxable: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  cessAmount: string;
  totalAmount: string;
  status: string;
  buyerGstin: string | null;
  lines: GstExportLine[];
};

export type GstManualReturnEntry = {
  id: number;
  entryType: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  partyGstin: string | null;
  placeOfSupply: string | null;
  taxRate: string | null;
  cessRate: string | null;
  taxableValue: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  cessAmount: string;
  originalInvoiceNumber: string | null;
  originalInvoiceDate: string | null;
  originalPeriod: string | null;
};

export type GstExportProblem = { severity: "error" | "warning"; code: string; message: string; record?: string };

const GSTIN_PATTERN = /^(?:[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])$/;
const GST_RATES = new Set([0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40]);
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const number = (value: string | null | undefined) => Number(value ?? "0");
const money = (value: number) => round2(value);
const dateForPortal = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
};
const periodForPortal = (period: string) => {
  const [year, month] = period.split("-");
  return `${month}${year}`;
};

function lineRate(line: GstExportLine) {
  return number(line.cgstRate) + number(line.sgstRate) + number(line.igstRate);
}

function lineTaxes(line: GstExportLine) {
  return number(line.cgstAmount) + number(line.sgstAmount) + number(line.igstAmount) + number(line.cessAmount);
}

function validateInvoice(invoice: GstExportInvoice, problems: GstExportProblem[]) {
  const label = invoice.invoiceNumber || `Invoice #${invoice.id}`;
  if (!invoice.invoiceNumber.trim()) problems.push({ severity: "error", code: "missing_invoice_number", message: "Invoice number is required.", record: label });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invoice.issueDate) || Number.isNaN(Date.parse(`${invoice.issueDate}T00:00:00Z`))) {
    problems.push({ severity: "error", code: "invalid_invoice_date", message: "Invoice date must be a valid YYYY-MM-DD date.", record: label });
  }
  if (!invoice.lines.length) problems.push({ severity: "error", code: "missing_invoice_lines", message: "Invoice has no tax lines.", record: label });
  const invoiceDate = /^\d{4}-\d{2}-\d{2}$/.test(invoice.issueDate) ? new Date(`${invoice.issueDate}T00:00:00Z`) : null;
  if (invoiceDate && !Number.isNaN(invoiceDate.valueOf()) && invoiceDate.toISOString().slice(0, 10) !== invoice.issueDate) {
    problems.push({ severity: "error", code: "invalid_invoice_date", message: "Invoice date is not a valid calendar date.", record: label });
  }
  for (const line of invoice.lines) {
    const taxable = number(line.taxableAmount);
    const rates = [line.cgstRate, line.sgstRate, line.igstRate, line.cessRate].map(number);
    const taxes = [line.cgstAmount, line.sgstAmount, line.igstAmount, line.cessAmount].map(number);
    if (!Number.isFinite(taxable) || taxable < 0 || !rates.every((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 100) || !taxes.every((tax) => Number.isFinite(tax) && tax >= 0)) {
      problems.push({ severity: "error", code: "invalid_tax_values", message: "Taxable value, tax rates, and tax amounts must be non-negative numbers.", record: label });
      continue;
    }
    const gstRate = lineRate(line);
    if (Math.abs(number(line.cgstRate) - number(line.sgstRate)) > 0.0001) problems.push({ severity: "error", code: "unbalanced_intrastate_rates", message: "CGST and SGST rates must be equal for intrastate supplies.", record: label });
    if (!GST_RATES.has(gstRate)) problems.push({ severity: "error", code: "unsupported_tax_rate", message: `GST rate ${gstRate}% is not in the supported GST rate set.`, record: label });
    if (gstRate === 0 && number(line.cessRate) === 0 && invoice.invoiceType !== "EXPORT") {
      problems.push({ severity: "error", code: "zero_rate_classification_missing", message: "A zero-tax domestic line needs an explicit nil-rated, exempt, or non-GST classification before it can be reported.", record: label });
    }
    const expected = [
      taxable * number(line.cgstRate) / 100,
      taxable * number(line.sgstRate) / 100,
      taxable * number(line.igstRate) / 100,
      taxable * number(line.cessRate) / 100,
    ];
    if (expected.some((value, index) => Math.abs(round2(value) - round2(taxes[index])) > 0.02)) {
      problems.push({ severity: "error", code: "tax_calculation_mismatch", message: "Stored tax does not reconcile to taxable value and stored tax rates.", record: label });
    }
    if (gstRate > 0 && (number(line.cgstRate) > 0 && number(line.igstRate) > 0 || number(line.sgstRate) > 0 && number(line.igstRate) > 0)) {
      problems.push({ severity: "error", code: "mixed_tax_jurisdictions", message: "A line cannot contain both intrastate and interstate GST components.", record: label });
    }
  }
  const sourceTax = invoice.lines.reduce((sum, line) => sum + lineTaxes(line), 0);
  const headerTax = number(invoice.cgstAmount) + number(invoice.sgstAmount) + number(invoice.igstAmount) + number(invoice.cessAmount);
  const sourceTaxable = invoice.lines.reduce((sum, line) => sum + number(line.taxableAmount), 0);
  if (Math.abs(round2(sourceTax) - round2(headerTax)) > 0.02 || Math.abs(round2(sourceTaxable) - round2(number(invoice.totalTaxable))) > 0.02) {
    problems.push({ severity: "error", code: "invoice_total_mismatch", message: "Invoice header totals do not match its stored line tax records.", record: label });
  }
  if (Math.abs(round2(number(invoice.totalTaxable) + headerTax) - round2(number(invoice.totalAmount))) > 0.02) {
    problems.push({ severity: "error", code: "invoice_grand_total_mismatch", message: "Taxable value plus stored GST does not reconcile to the invoice total.", record: label });
  }
}

function invoiceItems(invoice: GstExportInvoice) {
  return invoice.lines.map((line, index) => ({
    num: index + 1,
    itm_det: {
      rt: lineRate(line),
      txval: money(number(line.taxableAmount)),
      iamt: money(number(line.igstAmount)),
      camt: money(number(line.cgstAmount)),
      samt: money(number(line.sgstAmount)),
      csamt: money(number(line.cessAmount)),
    },
  }));
}

export function buildGstr1(gstin: string | null, period: string, invoices: GstExportInvoice[], manualEntries: GstManualReturnEntry[] = []) {
  const problems: GstExportProblem[] = [];
  if (!gstin || !GSTIN_PATTERN.test(gstin.toUpperCase())) problems.push({ severity: "error", code: "invalid_org_gstin", message: "A valid organization GSTIN is required to prepare GSTR-1." });
  const duplicateNumbers = new Set<string>();
  const seen = new Set<string>();
  const eligible = invoices.filter((invoice) => invoice.status === "acknowledged" && invoice.issueDate.startsWith(period));
  for (const invoice of invoices) {
    if (invoice.status !== "acknowledged" && invoice.issueDate.startsWith(period)) {
      problems.push({ severity: "warning", code: "invoice_not_finalized", message: `Invoice ${invoice.invoiceNumber} was not included because its e-invoice status is ${invoice.status}.`, record: invoice.invoiceNumber });
    }
  }
  for (const invoice of eligible) {
    validateInvoice(invoice, problems);
    const key = invoice.invoiceNumber.trim().toUpperCase();
    if (seen.has(key)) duplicateNumbers.add(key);
    seen.add(key);
    if (["B2B", "SEZWP", "SEZWOP", "B2BUR"].includes(invoice.invoiceType) && (!invoice.buyerGstin || !GSTIN_PATTERN.test(invoice.buyerGstin.toUpperCase()))) {
      problems.push({ severity: "error", code: "invalid_recipient_gstin", message: "Registered recipient GSTIN is missing or invalid.", record: invoice.invoiceNumber });
    }
    if (!invoice.placeOfSupply || !/^\d{2}$/.test(invoice.placeOfSupply.slice(0, 2))) {
      problems.push({ severity: "error", code: "invalid_place_of_supply", message: "A two-digit GST state code is required as place of supply.", record: invoice.invoiceNumber });
    }
    if (["SEZWP", "SEZWOP", "B2BUR"].includes(invoice.invoiceType)) {
      problems.push({ severity: "error", code: "unsupported_invoice_type", message: `${invoice.invoiceType} requires a return section not currently supported by this export.`, record: invoice.invoiceNumber });
    }
    if (invoice.supplyType === "deemed_export" || invoice.supplyType === "sez_supplies") {
      problems.push({ severity: "error", code: "unsupported_supply_type", message: `${invoice.supplyType} requires a dedicated return section not currently supported by this export.`, record: invoice.invoiceNumber });
    }
  }
  for (const duplicate of duplicateNumbers) problems.push({ severity: "error", code: "duplicate_invoice_number", message: `Duplicate invoice number ${duplicate} occurs more than once in the selected period.` });
  const documents = manualEntries.filter((entry) => ["credit_note", "debit_note", "amendment_b2b", "amendment_b2c"].includes(entry.entryType));
  const usedDocumentNumbers = new Set(eligible.map((invoice) => invoice.invoiceNumber.trim().toUpperCase()));
  for (const entry of documents) {
    const label = entry.invoiceNumber?.trim() || `GST return entry #${entry.id}`;
    const key = label.toUpperCase();
    if (!entry.invoiceNumber?.trim() || !entry.invoiceDate) problems.push({ severity: "error", code: "missing_document_reference", message: "Notes and amendments require a document number and date.", record: label });
    if (usedDocumentNumbers.has(key)) problems.push({ severity: "error", code: "duplicate_return_document", message: `Return document ${label} is already included in this period.`, record: label });
    usedDocumentNumbers.add(key);
    if (!entry.partyGstin || !GSTIN_PATTERN.test(entry.partyGstin.toUpperCase())) problems.push({ severity: "error", code: "unsupported_unregistered_note", message: "This source currently supports registered-recipient notes and B2B amendments only. Unregistered notes require additional source classification.", record: label });
    if (!entry.placeOfSupply || !/^\d{2}$/.test(entry.placeOfSupply.slice(0, 2))) problems.push({ severity: "error", code: "invalid_document_place_of_supply", message: "A two-digit GST state code is required as place of supply.", record: label });
    if (!entry.originalInvoiceNumber?.trim() || !entry.originalInvoiceDate || !entry.originalPeriod) problems.push({ severity: "error", code: "missing_original_invoice", message: "Notes and amendments require the original invoice number, date, and return period reference.", record: label });
    else if (entry.originalPeriod >= period) problems.push({ severity: "error", code: "invalid_original_period", message: "The original invoice period must be earlier than the selected return period.", record: label });
    if (entry.entryType === "amendment_b2c") problems.push({ severity: "error", code: "unsupported_b2c_amendment", message: "B2C amendments need an original B2CL/B2CS classification that is not stored on this return entry.", record: label });
    const taxable = number(entry.taxableValue);
    const tax = number(entry.cgstAmount) + number(entry.sgstAmount) + number(entry.igstAmount) + number(entry.cessAmount);
    const rate = number(entry.taxRate);
    const line: GstExportLine = {
      description: label, taxableAmount: entry.taxableValue,
      cgstRate: number(entry.igstAmount) > 0 ? "0" : String(rate / 2), cgstAmount: entry.cgstAmount,
      sgstRate: number(entry.igstAmount) > 0 ? "0" : String(rate / 2), sgstAmount: entry.sgstAmount,
      igstRate: number(entry.igstAmount) > 0 ? String(rate) : "0", igstAmount: entry.igstAmount,
      cessRate: entry.cessRate ?? "0", cessAmount: entry.cessAmount,
    };
    validateInvoice({
      id: entry.id, invoiceNumber: label, invoiceType: "B2B", supplyType: "regular", issueDate: entry.invoiceDate ?? "",
      placeOfSupply: entry.placeOfSupply, totalTaxable: entry.taxableValue, cgstAmount: entry.cgstAmount,
      sgstAmount: entry.sgstAmount, igstAmount: entry.igstAmount, cessAmount: entry.cessAmount,
      totalAmount: String(taxable + tax), status: "acknowledged", buyerGstin: entry.partyGstin, lines: [line],
    }, problems);
  }

  const b2b: any[] = [];
  const b2cl: any[] = [];
  const b2csGroups = new Map<string, any>();
  const exp: any[] = [];
  const cdnr: any[] = [];
  const b2ba: any[] = [];
  const b2cla: any[] = [];
  const interB2c = eligible.filter((invoice) => invoice.invoiceType === "B2C" && invoice.placeOfSupply?.slice(0, 2) !== gstin?.slice(0, 2));
  const threshold = period >= "2024-08" ? 100000 : 250000;
  for (const invoice of eligible) {
    const head = { inum: invoice.invoiceNumber, idt: dateForPortal(invoice.issueDate), val: money(number(invoice.totalAmount)) };
    if (invoice.invoiceType === "B2B") {
      const group = b2b.find((row) => row.ctin === invoice.buyerGstin!.toUpperCase());
      const target = group ?? { ctin: invoice.buyerGstin!.toUpperCase(), inv: [] as any[] };
      if (!group) b2b.push(target);
      target.inv.push({ ...head, pos: invoice.placeOfSupply!.slice(0, 2), rchrg: invoice.supplyType === "reverse_charge" ? "Y" : "N", inv_typ: "R", itms: invoiceItems(invoice) });
    } else if (invoice.invoiceType === "EXPORT") {
      const expType = number(invoice.igstAmount) > 0 ? "WPAY" : "WOPAY";
      const expGroup = exp.find((row) => row.exp_typ === expType) ?? { exp_typ: expType, inv: [] as any[] };
      if (!exp.includes(expGroup)) exp.push(expGroup);
      expGroup.inv.push({ ...head, itms: invoiceItems(invoice).map((item) => ({ num: item.num, itm_det: { txval: item.itm_det.txval, rt: item.itm_det.rt, iamt: item.itm_det.iamt, csamt: item.itm_det.csamt } })) });
    } else if (invoice.invoiceType === "B2C") {
      const interstate = invoice.placeOfSupply?.slice(0, 2) !== gstin?.slice(0, 2);
      if (interstate && number(invoice.totalAmount) > threshold) {
        const place = invoice.placeOfSupply!.slice(0, 2);
        const group = b2cl.find((row) => row.pos === place) ?? { pos: place, inv: [] as any[] };
        if (!b2cl.includes(group)) b2cl.push(group);
        group.inv.push({ ...head, itms: invoiceItems(invoice).map((item) => ({ num: item.num, itm_det: { txval: item.itm_det.txval, rt: item.itm_det.rt, iamt: item.itm_det.iamt, csamt: item.itm_det.csamt } })) });
      } else {
        for (const line of invoice.lines) {
          const rt = lineRate(line);
          const key = `${interstate ? "INTER" : "INTRA"}|${invoice.placeOfSupply!.slice(0, 2)}|${rt}`;
          const group = b2csGroups.get(key) ?? { sply_ty: interstate ? "INTER" : "INTRA", pos: invoice.placeOfSupply!.slice(0, 2), typ: "OE", rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 };
          group.txval += number(line.taxableAmount);
          group.iamt += number(line.igstAmount);
          group.camt += number(line.cgstAmount);
          group.samt += number(line.sgstAmount);
          group.csamt += number(line.cessAmount);
          b2csGroups.set(key, group);
        }
      }
    }
  }
  const manualItem = (entry: GstManualReturnEntry) => ({ num: 1, itm_det: {
    rt: number(entry.taxRate), txval: money(number(entry.taxableValue)), iamt: money(number(entry.igstAmount)),
    camt: money(number(entry.cgstAmount)), samt: money(number(entry.sgstAmount)), csamt: money(number(entry.cessAmount)),
  } });
  const manualValue = (entry: GstManualReturnEntry) => money(number(entry.taxableValue) + number(entry.cgstAmount) + number(entry.sgstAmount) + number(entry.igstAmount) + number(entry.cessAmount));
  for (const entry of documents) {
    const head = { inum: entry.invoiceNumber ?? "", idt: dateForPortal(entry.invoiceDate ?? ""), val: manualValue(entry) };
    if (entry.entryType === "credit_note" || entry.entryType === "debit_note") {
      const group = cdnr.find((row) => row.ctin === entry.partyGstin!.toUpperCase()) ?? { ctin: entry.partyGstin!.toUpperCase(), nt: [] as any[] };
      if (!cdnr.includes(group)) cdnr.push(group);
      group.nt.push({ ntty: entry.entryType === "credit_note" ? "C" : "D", nt_num: entry.invoiceNumber, nt_dt: dateForPortal(entry.invoiceDate!), val: head.val, pos: entry.placeOfSupply!.slice(0, 2), rchrg: "N", inv_typ: "R", itms: [manualItem(entry)] });
    } else if (entry.entryType === "amendment_b2b") {
      const group = b2ba.find((row) => row.ctin === entry.partyGstin!.toUpperCase()) ?? { ctin: entry.partyGstin!.toUpperCase(), inv: [] as any[] };
      if (!b2ba.includes(group)) b2ba.push(group);
      group.inv.push({ oinum: entry.originalInvoiceNumber, oidt: dateForPortal(entry.originalInvoiceDate!), ...head, pos: entry.placeOfSupply!.slice(0, 2), rchrg: "N", inv_typ: "R", itms: [manualItem(entry)] });
    }
  }
  const payload = {
    gstin: gstin?.toUpperCase() ?? "",
    fp: periodForPortal(period),
    b2b,
    b2ba,
    b2cl,
    b2cla,
    b2cs: Array.from(b2csGroups.values()).map((row) => ({ ...row, txval: money(row.txval), iamt: money(row.iamt), camt: money(row.camt), samt: money(row.samt), csamt: money(row.csamt) })),
    cdnr,
    exp,
  };
  const totals = eligible.reduce((acc, invoice) => ({
    taxable: acc.taxable + number(invoice.totalTaxable),
    cgst: acc.cgst + number(invoice.cgstAmount), sgst: acc.sgst + number(invoice.sgstAmount),
    igst: acc.igst + number(invoice.igstAmount), cess: acc.cess + number(invoice.cessAmount),
  }), { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 });
  return {
    payload,
    problems,
    summary: {
      invoiceCount: eligible.length, b2bCount: eligible.filter((invoice) => invoice.invoiceType === "B2B").length,
      creditDebitNoteCount: documents.filter((entry) => ["credit_note", "debit_note"].includes(entry.entryType)).length,
      amendmentCount: documents.filter((entry) => entry.entryType.startsWith("amendment")).length,
      b2cLargeCount: b2cl.reduce((count, row) => count + row.inv.length, 0), b2cSmallCount: eligible.filter((invoice) => invoice.invoiceType === "B2C").length - b2cl.reduce((count, row) => count + row.inv.length, 0),
      exportCount: exp.reduce((count, row) => count + row.inv.length, 0),
      taxableValue: money(totals.taxable), cgst: money(totals.cgst), sgst: money(totals.sgst), igst: money(totals.igst), cess: money(totals.cess),
      sourceScope: "Acknowledged e-invoices with line-level GST components",
    },
  };
}

export function buildGstr3b(gstin: string | null, period: string, invoices: GstExportInvoice[], purchaseRecords: number, purchaseTaxComponentRecords: number) {
  const problems: GstExportProblem[] = [];
  if (!gstin || !GSTIN_PATTERN.test(gstin.toUpperCase())) problems.push({ severity: "error", code: "invalid_org_gstin", message: "A valid organization GSTIN is required to prepare GSTR-3B." });
  if (purchaseRecords > 0) problems.push({ severity: "error", code: "purchase_tax_components_missing", message: `${purchaseRecords} purchase record(s) have no persisted reverse-charge, exempt/nil/non-GST classification and no eligible ITC tax-head split. GSTR-3B purchase sections cannot be completed from the current purchase schema${purchaseTaxComponentRecords > 0 ? ` (${purchaseTaxComponentRecords} record(s) have tax amounts)` : ""}.` });
  const eligible = invoices.filter((invoice) => invoice.status === "acknowledged" && invoice.issueDate.startsWith(period));
  for (const invoice of eligible) validateInvoice(invoice, problems);
  const summary = eligible.reduce((acc, invoice) => {
    const zeroRated = invoice.invoiceType === "EXPORT";
    const taxable = number(invoice.totalTaxable);
    const tax = { iamt: number(invoice.igstAmount), camt: number(invoice.cgstAmount), samt: number(invoice.sgstAmount), csamt: number(invoice.cessAmount) };
    if (zeroRated) {
      acc.zero.txval += taxable; acc.zero.iamt += tax.iamt; acc.zero.csamt += tax.csamt;
    } else {
      acc.outward.txval += taxable; acc.outward.iamt += tax.iamt; acc.outward.camt += tax.camt; acc.outward.samt += tax.samt; acc.outward.csamt += tax.csamt;
    }
    if (invoice.invoiceType === "B2C" && invoice.placeOfSupply?.slice(0, 2) !== gstin?.slice(0, 2)) {
      const key = invoice.placeOfSupply!.slice(0, 2);
      const row = acc.unregistered.get(key) ?? { pos: key, txval: 0, iamt: 0 };
      row.txval += taxable; row.iamt += tax.iamt; acc.unregistered.set(key, row);
    }
    return acc;
  }, {
    outward: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }, zero: { txval: 0, iamt: 0, csamt: 0 },
    rcm: { txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 }, unregistered: new Map<string, { pos: string; txval: number; iamt: number }>(),
  });
  const asAmounts = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, money(value)]));
  const payload = {
    gstin: gstin?.toUpperCase() ?? "",
    ret_period: periodForPortal(period),
    sup_details: {
      osup_det: asAmounts(summary.outward),
      osup_zero: asAmounts(summary.zero),
      osup_nil_exmp: { txval: 0 },
      isup_rev: asAmounts(summary.rcm),
      osup_nongst: { txval: 0 },
    },
    inter_sup: { unreg_details: Array.from(summary.unregistered.values()).map((row) => ({ pos: row.pos, txval: money(row.txval), iamt: money(row.iamt) })), comp_details: [], uin_details: [] },
    itc_elg: { itc_avl: [], itc_rev: [], itc_net: { iamt: 0, camt: 0, samt: 0, csamt: 0 }, itc_inelg: [] },
    inward_sup: { isup_details: [] },
    intr_ltfee: { intr_details: { iamt: 0, camt: 0, samt: 0, csamt: 0 } },
  };
  return {
    payload,
    problems,
    summary: {
      invoiceCount: eligible.length,
      taxableValue: money(summary.outward.txval + summary.zero.txval + summary.rcm.txval),
      taxableOutward: money(summary.outward.txval), zeroRated: money(summary.zero.txval), reverseCharge: money(summary.rcm.txval),
      cgst: money(summary.outward.camt + summary.rcm.camt), sgst: money(summary.outward.samt + summary.rcm.samt),
      igst: money(summary.outward.iamt + summary.zero.iamt + summary.rcm.iamt), cess: money(summary.outward.csamt + summary.zero.csamt + summary.rcm.csamt),
      itc: { status: purchaseRecords ? "blocked: source purchase tax classification and tax-head split missing" : "0.00", availableFromPurchases: false },
      sourceScope: "Acknowledged e-invoices with line-level GST components; zero-rated classification from export invoice type",
    },
  };
}
