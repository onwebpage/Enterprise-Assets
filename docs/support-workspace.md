# Support workspace

The platform-admin panel includes a Support Ticket Management workspace backed by the existing ticket table. It adds conversation events and a durable email outbox using additive tables created at API startup. Existing tickets are retained.

The workspace supports search, status and priority filters, staff assignment, public replies, private notes, resolution details and activity timestamps. First-response and resolution durations are calculated from recorded events. Historical tickets without matching events show no duration.

## Email delivery

Creation, public replies and status changes enqueue messages when the ticket has a reporter email. Private notes never enqueue email. Configure `RESEND_API_KEY` and `SUPPORT_EMAIL_FROM` in the API deployment to enable delivery through Resend. Without these settings, messages remain in the outbox. Delivery retries up to eight attempts. The sender must be accepted by the provider.

The overdue threshold defaults to 48 hours and can be changed with `SUPPORT_OVERDUE_HOURS`. It is measured from ticket creation for unresolved tickets.

## Verification

The isolated business-workflow fixture can be run from the repository root with

    pnpm --filter @workspace/omni-erp exec tsx ../api-server/scripts/test-support-workspace.ts

The fixture exercises creation, a private note, a public reply, resolution and simulated email delivery without contacting a database or email provider. A deployment still needs a real database and provider verification.

## Scope

The customer ticket portal, customer-specific access and attachments are not implemented in this workspace. Do not expose the admin workspace endpoints as customer endpoints.
