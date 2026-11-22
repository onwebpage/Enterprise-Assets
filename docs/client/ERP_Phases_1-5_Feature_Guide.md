# ZorvanI ERP Feature Guide

## Invoice, product units, payments, and GST returns

**Client user guide and implementation status**  
**Scope:** Development Phases 1–5  
**Prepared:** 22 November 2026

## Executive summary

The ERP includes five connected enhancements for accounts receivable, product data, customer payment instructions, GST return preparation, and GST integration readiness.

Users with the relevant permissions can create invoices, preview and print them, download PDFs, assign product units, and add an organization-provided payment QR and bank details to invoices. The GST Returns area prepares validated return JSON, shows summaries and validation messages, and retains generated-export history.

Portal integration is **not connected**. The current deployment accepts an organization GSTIN and encrypted, provider-issued credential bundle for configuration purposes. It has no verified GSP adapter. Upload, filing, authentication, and provider status refresh are unavailable. The application blocks those operations and does not report a successful submission.

Return generation is also bounded by available accounting data. GSTR-1 uses acknowledged e-invoices with line-level GST components and supports selected sections. GSTR-3B generation is blocked when purchase records exist because the current purchase data does not contain the classifications and tax-head detail needed to calculate complete inward-supply and ITC sections. The pinned GSTR-3B schema is marked **Draft**.

## Implementation at a glance

| Phase | Implemented in the ERP | Current boundary |
|---|---|---|
| 1. Invoice printing and PDF | Invoice preview, browser/native print, PDF download, A4/A5/80 mm formats, invoice and payment details | Printed GST display is based on the stored tax amount and available GSTINs; the invoice form does not calculate tax from a rate table. |
| 2. Product units | Predefined and organization-scoped custom units; product selection copies unit and selling price to invoice lines | Existing invoice lines may have no unit. Unit conversion is not provided. |
| 3. Payment details | Optional organization UPI/bank fields and upload, preview, replacement, and removal of an existing QR image | QR display only. No payment gateway, payment verification, or automatic reconciliation. |
| 4. GST return JSON | Period selection, selected GSTR-1/GSTR-3B payloads, validation, summaries, downloads, and generation history | Only supported source records/sections are exported. A generated file is not a filed return. GSTR-3B schema is Draft. |
| 5. Portal integration | GSTIN-aware provider configuration, encrypted credential storage, permission checks, and audit records | No provider adapter is configured. Upload, filing, authentication, and status refresh are blocked. |

## User guide

### Phase 1 — Invoice printing and PDF

**Navigation:** **Finance → Accounts Receivable → Invoices**. The invoice list contains a **Print** action and a **PDF** action for each invoice.

**Permissions:** `Accounts Receivable / view` to view, preview, print, and download. `Accounts Receivable / create` to create an invoice. `Accounts Receivable / edit` to update one. Administrators assign these permissions in **Administration → Roles & Permissions**.

#### Create or edit an invoice

1. Open **Invoices** and select **New Invoice**.
2. Choose a customer and enter invoice and due dates. Leave **Invoice #** blank to use the automatic number.
3. Add a line description, quantity, unit, and unit price. Select a product to fill its description, unit, and selling price, then adjust values if needed.
4. Enter the discount, if any, and the **Tax Amount (GST)**. The form shows the subtotal, discount, tax, and grand total.
5. Select **Create Invoice**. To edit, use the invoice row's edit action and select **Save Changes**.

#### Preview, print, and download

1. In the invoice list, select **Print** for the invoice. This opens **Print Invoice** with a live preview.
2. Choose **A4**, **A5**, or **80 mm Thermal**. The last selected format is remembered in the browser.
3. Review the preview. It is rendered from invoice data and excludes ERP navigation and other page controls.
4. Select **Print** to open the device/browser print service. On Android, the app uses the native print service where available.
5. Select **Download PDF** in the preview to save a PDF. The invoice row also has a **PDF** shortcut using the last selected format.

**Expected result:** The invoice document includes company and customer details, invoice number and dates, line quantities and units, unit prices and amounts, totals, payment status, and configured payment details. The layout uses the chosen paper size. Long A4 invoices continue across pages with the table header repeated.

**Tax and calculation notes:** Each line amount is quantity × unit price, rounded to two decimal places. Subtotal is the sum of line amounts. Discount is applied before tax. The invoice form takes a tax amount in currency; it does not calculate GST from a selected tax rate. The print layout derives taxable amount as subtotal less discount. When both company and customer GSTINs are valid, it displays the stored tax as CGST plus SGST when their state codes match, or as IGST when they differ. If a GSTIN is missing or invalid, it displays a single GST/Tax row. Confirm the invoice tax amount and GSTINs before issuing the invoice.

**Important notes:** A4 portrait is the default. A5 is landscape. Thermal output is continuous 80 mm paper and may require printer-specific margin settings. Existing invoices with no stored unit continue to display without a unit. PDF and print actions do not submit invoices to a tax authority.

**Business value:** Staff can send a consistent invoice document directly from Accounts Receivable, reducing manual reformatting and making the invoice easier to review, print, and share.

### Phase 2 — Product units of measurement

**Navigation:** **Administration → Master Data Management → Products & SKUs**.

**Permissions:** `Master Data Management / view` to browse products; `create` to add products and custom units; `edit` to change products. Invoice users also need the relevant Accounts Receivable permission to create or edit invoice lines.

#### Create a product with a unit

1. Open **Products & SKUs** and choose **Add Product**.
2. Enter the SKU and product name.
3. Select **Unit of measure**. The predefined choices are **PCS, KG, Gram, Litre, ML, Meter, CM, Box, Dozen, Pack, Set,** and **Ton**. New products default to **PCS**.
4. To add a custom unit, enter its name in **Add custom unit** and select **Add unit**. The new unit is added to the organization’s unit list and selected for the current product.
5. Enter the selling price and other product details, then save. To edit an existing product, select its edit action, change the unit, and save.

#### Use a product on an invoice

1. In **Accounts Receivable → Invoices**, create or edit an invoice.
2. Select a product from the product selector on a line. The form copies the SKU/name description, product unit, and selling price into that line.
3. Enter the quantity. Review or edit the unit and price, then save the invoice.

**Expected result:** The unit is stored on the invoice line and appears beside quantity in the invoice preview, print layout, and PDF. The line amount remains quantity × unit price; changing a unit label does not convert or recalculate quantities.

**Important notes:** Custom units are organization-scoped. A product unit is a label for the item’s quantity; the ERP does not convert between units such as KG and Gram. Historical invoice lines can retain a blank unit if they predate the unit field.

**Business value:** Product and invoice records use a consistent quantity label, helping staff read and compare transactions accurately.

### Phase 3 — Organization payment details and UPI QR

**Navigation:** **Administration → Settings → General → Payment Details**. The same **General** section contains **Company Information**, including the organization GSTIN.

**Permissions:** `Settings / edit` to change company details, GSTIN, payment details, or QR image.

#### Configure payment information

1. Open **Settings**, select **General**, and scroll to **Payment Details**.
2. Enter any applicable UPI ID, account holder name, bank name, account number, IFSC code, or payment instructions. These fields are optional.
3. Select **Save payment details**.
4. To add a QR, select **Upload existing UPI QR** and choose a PNG, JPG, or JPEG image no larger than 2 MB. Review the image preview.
5. Use **Replace QR image** to replace it or **Remove QR** to remove it. Removing the QR does not clear the separately entered payment fields.
6. Review **Invoice preview · Scan & Pay**. It previews the organization details that will be printed when at least one payment field or QR is configured.

**Expected result:** Invoices show a **Scan & Pay** payment section with the configured QR and/or details. The section is hidden when no payment information is configured. Customers scan the organization-provided QR with their own payment application or use the printed bank details.

**Important notes:** Upload only the company’s existing QR. The ERP never creates a QR or assumes a UPI ID. This feature does not process payments, confirm that a customer paid, or reconcile payments. Customers should verify the beneficiary details in their payment application before paying.

**Business value:** Invoices can provide consistent payment instructions without requiring staff to add them manually to each document.

### Phase 4 — GST Return Management

**Navigation:** **Finance → GST Returns → Generate JSON**. Other GST Returns tabs are **Overview**, **Returns**, and **Portal Integration**.

**Permissions:** `GST / view` to review the module, history, and download generated JSON; `GST / create` to generate a return. Manual return records use the corresponding GST create/edit permissions.

#### Generate and download JSON

1. Confirm the organization GSTIN under **Administration → Settings → General → Company Information**.
2. Open **GST Returns → Generate JSON**.
3. Select **GSTR-1 · Outward supplies** or **GSTR-3B · Monthly summary**.
4. Select the financial year and return month. The application converts these selections to a monthly return period. Future periods are rejected.
5. Select **Generate & Validate**. Review the schema version/status, summary cards, validation messages, and JSON preview.
6. If validation passes, select **Download JSON**. The generated export is saved in **Generation history**, where it can be downloaded again. Use **Refresh** to reload history for the selected return type and period.

**GSTR-1 scope and limits:** The current builder includes B2B, B2C large and small supplies, exports, registered-recipient credit/debit notes, and B2B amendments when their source data is complete. It uses acknowledged e-invoices with line-level GST components. B2C amendments, unregistered-recipient notes, B2BUR/SEZ sections, deemed exports, and other unsupported classifications block export. Domestic zero-tax lines require an explicit nil-rated, exempt, or non-GST classification that is not currently present in the source path, so they are reported as validation errors rather than silently classified.

**GSTR-3B scope and limits:** The builder summarizes acknowledged outward e-invoices and exports and can group interstate B2C supplies. It does not infer missing purchases or ITC. If purchase records exist, generation is blocked because the source data lacks the required reverse-charge, exempt/nil/non-GST classifications and eligible ITC tax-head split. The current builder does not provide populated purchase ITC sections from those records.

**Pinned schemas in the implementation:**

| Return | Schema versions used | Status in code |
|---|---|---|
| GSTR-1 | v4.0 for periods before May 2025; v4.1 from May 2025 through February 2026; v5.0 from March 2026 onward | Final |
| GSTR-3B | v7.1 | Draft |

**Validation checks:** Organization and recipient GSTIN format; invoice number, date, and place of supply; supported tax rates; line and header totals; tax calculations; duplicate invoice/document numbers; required original references for notes and amendments; and the pinned JSON request schema. Validation errors are shown before JSON download. Source accounting records are not silently changed.

**Expected result:** A schema-versioned JSON payload, summary, validation report, and history entry for a valid export. If errors remain, the user sees the messages and the export cannot be downloaded.

**Important notes:** A generated JSON file is not an uploaded or filed GST return. The application’s GSTR-1 JSON is built as a GSTN Taxpayer API save payload; compatibility with a separately downloaded portal offline utility must be confirmed before manual portal use. GSTR-3B v7.1 is marked Draft in the implementation. Review source data and obtain tax-professional approval before relying on a return.

**Business value:** The workflow gives finance users a period-based return preparation view and surfaces missing or inconsistent source records before they export data.

### Phase 5 — GST Portal Integration framework

**Navigation:** **Finance → GST Returns → Portal Integration**. Configure the organization GSTIN separately in **Administration → Settings → General → Company Information**.

**Permissions:** `GST / view` to view integration status and attempt history; `GST / edit` to save or remove provider credentials. GST upload attempts require `GST / create`, but the current user interface disables upload because no adapter is available. Filing is blocked in the API.

#### Configure provider details

1. Confirm the organization GSTIN in **Settings → General → Company Information** and save it with the organization settings.
2. Open **GST Returns → Portal Integration**.
3. Enter the contracted GSP/provider name and the credential bundle supplied by that provider in its documented JSON format.
4. Select **Save credentials**. The application encrypts the credential bundle at rest. It does not return the stored secret to the browser.
5. Review **Connection status** and **Upload attempt history**. A stored credential bundle is shown as **Not connected** until a verified provider adapter exists.
6. Use **Remove credentials** to delete the stored bundle when required.

**Expected result:** Provider name and encrypted credentials are stored for the organization and configuration actions are audited. This is configuration readiness only. It does not authenticate with GSTN or a GSP.

**Current unavailable operations:** In **Generate JSON**, the action is **Upload unavailable**. No network request is sent. If an API upload call is made, the server records a blocked/failed local attempt and returns that no external request was sent. **Refresh unavailable** is shown in attempt history. Filing requests are also blocked and audited. The application does not claim that a return was uploaded, verified, or filed.

**Important notes:** No GSP/provider adapter is configured in this deployment, so the provider-specific credential names and authentication process cannot yet be documented. Do not paste GST Portal passwords or OTPs unless a contracted provider explicitly requires them through an approved flow. Production use requires an authorized provider, its integration specification and credentials, required network access, security review, and end-to-end testing. Keep the encryption key stable and managed by the deployment team.

**Business value:** The ERP has a controlled place for organization-level provider setup and audit history while preventing a false success state before a real integration is available.

## Complete user workflow

1. A product administrator creates or updates the item in **Master Data Management → Products & SKUs** and selects its unit.
2. An organization administrator sets the GSTIN and optional payment details/QR in **Settings → General**.
3. An Accounts Receivable user creates or edits an invoice, selects products, checks quantities and prices, enters the tax amount, and saves it.
4. The user opens the invoice **Print** preview, reviews the company/customer/tax/payment details, then prints or downloads a PDF.
5. A GST user confirms that source records are complete and eligible, then selects a return type and period under **GST Returns → Generate JSON**.
6. The user reviews summaries and validation, then downloads a valid export. This ends the in-app workflow today. GST Portal upload, authentication, filing, and provider status refresh are not available.

## Navigation and permission reference

| Feature | ERP path | Permission needed |
|---|---|---|
| Create/edit invoices | Finance → Accounts Receivable → Invoices | Accounts Receivable: create/edit |
| Preview, print, download PDF | Finance → Accounts Receivable → Invoices → row **Print** or **PDF** | Accounts Receivable: view |
| Create/edit product units | Administration → Master Data Management → Products & SKUs | Master Data Management: create/edit |
| Add custom unit | Products & SKUs → product form → **Add custom unit** | Master Data Management: create |
| Set organization GSTIN | Administration → Settings → General → Company Information | Settings: edit |
| Set payment details and QR | Administration → Settings → General → Payment Details | Settings: edit |
| Generate GST JSON | Finance → GST Returns → Generate JSON | GST: create |
| View/download JSON history | Finance → GST Returns → Generate JSON → Generation history | GST: view |
| Configure provider credentials | Finance → GST Returns → Portal Integration | GST: edit |
| View portal attempt history | Finance → GST Returns → Portal Integration → Upload attempt history | GST: view |

Permission names are module/action pairs. The organization’s administrator assigns them in **Administration → Roles & Permissions**.

## Security and data management

- Invoice, product, payment, return, and provider records are scoped to the authenticated organization in the reviewed routes.
- Product units are organization-specific. The company’s QR image is stored through the existing document storage tables and is checked as PNG/JPEG with a 2 MB limit.
- Provider credentials are encrypted at rest with AES-256-GCM and are not returned to the frontend. The deployment must configure and preserve `INTEGRATION_ENCRYPTION_KEY`; credential rotation needs a planned migration/re-encryption procedure.
- Provider configuration, removal, blocked upload requests, and blocked filing requests write audit records. A blocked attempt is a local ERP event, not evidence of contact with a provider.
- Users should treat invoices, GSTINs, bank details, return JSON, and provider credentials as organization-sensitive information.

## Implementation and verification status

**Present in the codebase:** invoice preview/printing/PDF formats; product UOM selection and custom units; organization payment details/QR; GSTR-1/GSTR-3B JSON builders and local schema validation; generated-export history; encrypted GST provider configuration; and fail-closed, audited upload/filing paths.

**Development checks recorded as passing:** all three available phase-focused test scripts (`test:finance-returns`, `test:gst-return-export`, `test:gst-portal-config`); workspace typecheck; production build; and `git diff --check`.

**Not verified against a production-like system:** database-backed persistence and organization isolation, real browser print output and long multi-page layout, QR upload/replacement/removal against a live database, current GST Portal acceptance, GSP authentication, upload, filing, or provider status refresh. The database migrations have not been applied by this documentation task.

## Pending items before production use

1. Confirm and apply reviewed migrations 0006–0010 in order in a backed-up staging environment, then verify existing and new records.
2. Complete database-backed tests for invoice UOM persistence, QR workflows, return generation history, RBAC, and organization isolation.
3. Run browser checks for A4/A5/thermal print, page breaks, and print/PDF content.
4. Confirm return JSON against the current official schema/utility for the target tax periods. Resolve duplicate keys reported in the GSTR-1 v5 schema build warning. Do not use the Draft GSTR-3B v7.1 schema as a final portal-compatibility claim.
5. Extend source financial records/classifications where needed for exempt/nil supplies, purchase ITC, reverse charge, and unsupported GSTR-1 sections. Keep generation blocked until records can be reported accurately.
6. Select an authorized GSP/provider, agree on its supported API and verification workflow, receive its credentials and network requirements, and build/verify the provider adapter. Until then, portal operations remain unavailable.
7. Configure and back up `INTEGRATION_ENCRYPTION_KEY` securely, then test credential storage, recovery, and rotation procedures.

## Client presentation outline

The editable presentation contains the following slides. It uses editable text and diagrams; no ERP screenshots are included.

1. **ERP Feature Enhancements** — Phases 1–5 and the scope of the briefing.
2. **Project Overview** — Five connected improvements across invoices, products, payments, and GST.
3. **Enhancement Objectives** — Improve document quality, quantity consistency, payment instructions, and return preparation.
4. **Phase 1 — Invoice Management** — Create, preview, print, and download with A4/A5/80 mm formats.
5. **Phase 2 — Product and Unit Management** — Predefined/custom units carried onto invoice lines.
6. **Phase 3 — Digital Payment QR** — Organization-provided UPI QR and bank details shown on invoices.
7. **Phase 4 — GSTR-1 JSON** — Return period, supported supplies, validation, summaries, and current limits.
8. **Phase 4 — GSTR-3B JSON** — Outward summary and the current purchase/ITC and Draft-schema boundary.
9. **Phase 5 — GST Integration Framework** — Encrypted configuration, audit trail, and disabled external actions.
10. **Complete User Workflow** — Product setup through invoice generation and return export.
11. **Business Benefits** — Better readability, consistent units, clearer payment instructions, and visible data issues.
12. **Security and Data Management** — Organization scope, permissions, credential encryption, and audit events.
13. **Implementation Status** — What is available, what passed in local checks, and what remains unverified.
14. **Production Dependencies and Conclusion** — Schemas, source-data needs, GSP access, and next steps.

## Conclusion

The implemented enhancements provide a practical invoice-to-return preparation workflow with visible validation and organization-level configuration. Invoice printing, product units, payment details, and JSON export are available within their documented limits. The GST integration remains a readiness framework: actual upload, filing, authentication, and status refresh require an authorized provider adapter and production verification. Return exports should be used only after source data and schema status have been reviewed for the selected period.
