import assert from "node:assert/strict";
import express from "express";

// This test replaces database and mail operations before importing the workspace.
process.env.SUPABASE_DATABASE_URL = "postgresql://fixture:fixture@localhost:5432/fixture";
const { pool } = await import("@workspace/db");
const tickets: any[] = [], events: any[] = [], outbox: any[] = [], submissions: any[] = [];
let nextId = 1;
const now = () => new Date().toISOString();
async function query(sql: string, values: any[] = []) {
  const q = sql.replace(/\s+/g, " ").trim();
  if (["BEGIN", "COMMIT", "ROLLBACK"].includes(q)) return { rows: [] };
  if (q.startsWith("INSERT INTO admin_support_tickets")) {
    const t = { id: nextId++, ticket_number: values[0], subject: values[1], description: values[2],
      reporter_name: values[3], reporter_email: values[4], category: values[5], priority: values[6],
      status: "open", assigned_to: null, resolution: null, created_at: now(), updated_at: now() };
    tickets.push(t); return { rows: [t] };
  }
  if (q.startsWith("INSERT INTO support_workspace_events")) {
    events.push({ ticket_id: values[0], kind: values[1], body: values[2], actor: values[3],
      details: JSON.parse(values[4]), created_at: now() }); return { rows: [] };
  }
  if (q.startsWith("INSERT INTO support_ticket_submission_details")) {
    submissions.push({ ticket_id: values[0], company_name: values[1], mobile_number: values[2],
      attachment_name: values[3], attachment_type: values[4], attachment_data: values[5] }); return { rows: [] };
  }
  if (q.startsWith("SELECT t.*,o.name AS org_name,d.company_name")) {
    const t = tickets.find(t => t.id === values[0]);
    const d = submissions.find(d => d.ticket_id === values[0]);
    return { rows: t ? [{ ...t, ...d }] : [] };
  }
  if (q.startsWith("SELECT * FROM support_workspace_events")) return { rows: events.filter(e => e.ticket_id === values[0]) };
  if (q.startsWith("SELECT attachment_name,attachment_data")) return { rows: submissions.filter(d => d.ticket_id === values[0]) };
  if (q.startsWith("INSERT INTO support_email_outbox")) {
    outbox.push({ id: outbox.length + 1, ticket_id: values[0], recipient: values[1], subject: values[2],
      body: values[3], state: "pending" }); return { rows: [] };
  }
  if (q.startsWith("SELECT * FROM admin_support_tickets")) return { rows: tickets.filter(t => t.id === values[0]).map(t => ({ ...t })) };
  if (q.startsWith("SELECT username FROM super_admins")) return { rows: values[0] === "agent" ? [{ username: "agent" }] : [] };
  if (q.startsWith("UPDATE admin_support_tickets SET status=")) {
    const t = tickets.find(t => t.id === values[4]);
    Object.assign(t, { status: values[0], priority: values[1], assigned_to: values[2], resolution: values[3], updated_at: now() });
    return { rows: [t] };
  }
  if (q.startsWith("UPDATE admin_support_tickets SET updated_at=")) return { rows: [] };
  if (q.startsWith("UPDATE support_email_outbox SET attempts=")) return { rows: outbox.filter(m => m.state === "pending") };
  if (q.startsWith("UPDATE support_email_outbox SET state='delivered'")) {
    const m = outbox.find(m => m.id === values[0]); if (m) m.state = "delivered"; return { rows: [] };
  }
  throw new Error("Unexpected fixture query");
}
const client = { query, release() {} };
Object.assign(pool, { query, connect: async () => client });
const { default: router, publicSupportRouter } = await import("../src/routes/support-workspace");
const app = express();
app.use(express.json());
app.use("/support", publicSupportRouter);
// Supply the actor metadata normally provided by the existing admin panel.
app.use((req, _res, next) => { (req as any).admin = { username: "agent" }; next(); });
app.use(router);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => server.once("listening", resolve));
const address = server.address();
assert(address && typeof address !== "string");
const base = "http://127.0.0.1:" + address.port;
async function request(path: string, method: string, body: unknown) {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert(res.ok, method + " " + path + " returned " + res.status);
  return await res.json() as any;
}
try {
  const created = await request("/tickets", "POST", { subject: "Invoice question", description: "Invoice total needs review",
    reporterName: "Test Customer", reporterEmail: "customer@example.test", category: "billing", priority: "high" });
  const id = created.data.id;
  assert.match(created.data.ticket_number, /^TKT-/);
  assert.equal(outbox.length, 1);
  await request("/tickets/" + id + "/messages", "POST", { kind: "note", body: "Review invoice history" });
  assert.equal(outbox.length, 1);
  await request("/tickets/" + id + "/messages", "POST", { kind: "reply", body: "We are reviewing your invoice." });
  assert.equal(outbox.length, 2);
  await request("/tickets/" + id, "PATCH", { status: "resolved", priority: "high", assignedTo: "agent", resolution: "Corrected invoice" });
  assert.equal(tickets[0].status, "resolved");
  assert.equal(outbox.length, 3);
  assert.deepEqual(events.map(e => e.kind), ["created", "note", "reply", "status", "update"]);
  // Existing tickets may retain the legacy priority and a former assignee.
  tickets[0].priority = "critical";
  tickets[0].assigned_to = "former-agent";
  await request("/tickets/" + id, "PATCH", { status: "resolved", priority: "critical", assignedTo: "former-agent", resolution: "Corrected invoice" });
  assert.equal(tickets[0].priority, "critical");
  assert.equal(tickets[0].assigned_to, "former-agent");
  const submitted = await request("/support/tickets", "POST", {
    customerName: "Test Customer", companyName: "Example Company", email: "customer@example.test",
    mobile: "+91 9876543210", category: "technical", subject: "Report issue", description: "Report did not load",
    priority: "critical", attachment: { name: "screenshot.png", type: "image/png", base64: Buffer.from("test attachment").toString("base64") },
  });
  const publicTicket = tickets.find(t => t.ticket_number === submitted.ticketNumber);
  assert(publicTicket);
  const detail = await (await fetch(base + "/tickets/" + publicTicket.id)).json() as any;
  assert.equal(detail.data.ticket.company_name, "Example Company");
  assert.equal(detail.data.ticket.mobile_number, "+91 9876543210");
  assert.equal(detail.data.ticket.attachment_name, "screenshot.png");
  const attachment = await fetch(base + "/tickets/" + publicTicket.id + "/attachment");
  assert.equal(await attachment.text(), "test attachment");
  await request("/tickets/" + publicTicket.id + "/messages", "POST", { kind: "reply", body: "We fixed the report." });
  await request("/tickets/" + publicTicket.id, "PATCH", { status: "resolved", priority: "critical", assignedTo: "agent", resolution: "Fixed" });
  assert.equal(publicTicket.status, "resolved");
  assert.equal(outbox.length, 6);
  process.env.RESEND_API_KEY = "fixture";
  process.env.SUPPORT_EMAIL_FROM = "support@example.test";
  const originalFetch = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = (async () => { sent++; return new Response("{}", { status: 200 }); }) as typeof fetch;
  try {
    const { deliverSupportEmails } = await import("../src/lib/support-email");
    await deliverSupportEmails();
    assert.equal(sent, 6);
    assert(outbox.every(m => m.state === "delivered"));
  } finally { globalThis.fetch = originalFetch; }
  console.log("Support workspace fixture workflow passed.");
} finally {
  await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
}
