# Advanced AP/AR

The Accounts Payable and Accounts Receivable pages include an Advanced tab. Finance has an AP/AR Controls tab for account mappings, posting review, and reconciliation. All new APIs enforce the existing module permissions and company scope. Finance posting and configuration require finance edit permission.

## Deployment and data safety

The API runs [`setup-advanced-ap-ar.sql`](../scripts/setup-advanced-ap-ar.sql) after the advanced finance migration at startup. The migration adds rules, source to journal links, proposals, and dunning notices. It does not drop, truncate, or rewrite existing users, documents, payments, or journal balances. Existing duplicate document numbers are retained. New document numbers are protected against duplicates. Positive customer credit limits are enforced on newly issued invoices; zero retains the previous unlimited behavior. Posted source amounts and lines are protected, while invoice or bill settlement fields can still update as payments arrive.

Before production rollout, back up the database and record counts of users, AR/AP documents and payments, GL entries, and audit logs. Apply migrations to a production clone, run the workflows below, and compare those counts before deploying. The production connection must be verified; an untested migration must not be deployed against the only copy of company data.

## Workflow

1. Create an advanced ledger and active chart accounts. In Finance AP/AR Controls, configure each source type with a ledger, control account, offset account, and tax account where needed. AR control uses an asset account; AP control uses a liability account. Payments offset an asset account. Invoice revenue uses income; bill cost uses expense or asset. Ledger currency must match the customer or vendor currency.
2. In the posting queue, create a journal for each issued invoice, bill, or recorded payment. The entry is balanced to exact cents in the same transaction as its source link. A ledger requiring approval creates a draft for independent approval and posting in Advanced Accounting. A draft posting can be cancelled before approval. A ledger without approval posts immediately. Period, company, account, currency, amount, duplicate number, and document line totals are checked.
3. In AP, paste labeled digital invoice text, inspect the extracted fields and warnings, then create a draft bill. The draft has a clearly marked unitemized line that must be reviewed in Bills before issue. Three-way matching checks purchase invoice vendor, PO line, accepted goods receipt line quantity, ordered quantity, and unit price. It is read-only and does not silently approve exceptions.
4. AP suggests due bills from current unpaid balances and excludes bills already in an open proposal. The user can review and select bill IDs. The creator cannot approve their own proposal. Recording an approved proposal creates AP payment records and updates bill balances in one transaction. Bank settlement and journal posting are separate controls.
5. AR risk scores use overdue exposure, overdue invoice count, account status, and credit exposure. Collection expected dates use actual average customer payment delay where available. Dunning prepares internal notices for overdue invoices; it does not claim external delivery. Payment allocation suggests invoices using exact reference match first, then due date. Confirmed allocations record AR payments and update invoice balances atomically.
6. Finance reconciliation reports source totals, linked and posted counts, unlinked amounts, pending amounts, changed source totals, journal debits and credits, and posting variance. Investigate all nonzero exceptions before close.

## Scope and remaining gates

Digital intake accepts invoice text; scanned PDFs and images require a configured OCR provider. Dunning notices are prepared internally because this ERP has no outbound email provider. Existing legacy invoice and payment creation remains available and appears in the posting queue; it does not automatically post to the advanced ledger. Payment proposals record ERP payments but do not initiate bank transfers. These boundaries are visible in the UI and API responses.

The SQL syntax, TypeScript build, and pure accounting and extraction tests pass locally. A reachable staging database and authenticated UI are still required for migration, concurrent payment, RBAC, and end to end workflow tests before redeployment.
