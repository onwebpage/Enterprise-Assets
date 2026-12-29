import { pool } from "@workspace/db";

// Additive tables for conversation history and notification delivery.
export async function ensureSupportWorkspaceSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_support_tickets (
      id SERIAL PRIMARY KEY, ticket_number TEXT NOT NULL UNIQUE, subject TEXT NOT NULL,
      description TEXT, org_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
      reporter_name TEXT, reporter_email TEXT, priority TEXT NOT NULL DEFAULT 'medium',
      category TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'open',
      assigned_to TEXT, resolution TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS support_workspace_events (
      id BIGSERIAL PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES admin_support_tickets(id),
      kind TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS support_workspace_events_ticket_idx
      ON support_workspace_events(ticket_id, created_at, id);
    CREATE TABLE IF NOT EXISTS support_ticket_submission_details (
      ticket_id INTEGER PRIMARY KEY REFERENCES admin_support_tickets(id),
      company_name TEXT NOT NULL, mobile_number TEXT NOT NULL,
      attachment_name TEXT, attachment_type TEXT, attachment_data BYTEA
    );
    CREATE TABLE IF NOT EXISTS support_email_outbox (
      id BIGSERIAL PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES admin_support_tickets(id),
      recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), delivered_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
