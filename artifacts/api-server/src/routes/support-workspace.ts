import { randomUUID } from "node:crypto";
import { Router } from "express";
import { pool } from "@workspace/db";
type PoolClient = { query: (text: string, values?: unknown[]) => Promise<unknown> };
import type { AdminRequest } from "../middlewares/adminAuth";

const router = Router();
export const publicSupportRouter = Router();
const statuses = new Set(["open", "in_progress", "waiting_for_customer", "resolved", "closed"]);
const priorities = new Set(["low", "medium", "high", "critical"]);
const storedPriorities = new Set([...priorities, "urgent"]);
const overdueHours = Math.max(1, Number(process.env.SUPPORT_OVERDUE_HOURS) || 48);

async function event(client: PoolClient, id: number, kind: string, body: string, actor: string, details: object = {}) {
  await client.query("INSERT INTO support_workspace_events(ticket_id,kind,body,actor,details) VALUES ($1,$2,$3,$4,$5)",
    [id, kind, body, actor, JSON.stringify(details)]);
}
async function email(client: PoolClient, ticket: { id: number; ticket_number: string; subject: string; reporter_email: string | null }, message: string) {
  if (!ticket.reporter_email) return;
  await client.query("INSERT INTO support_email_outbox(ticket_id,recipient,subject,body) VALUES ($1,$2,$3,$4)",
    [ticket.id, ticket.reporter_email, "[" + ticket.ticket_number + "] " + ticket.subject,
      message + "\n\nTicket: " + ticket.ticket_number + "\nZorvanI ERP Support"]);
}

type TicketAttachment = { name: string; type: string; data: Buffer };
type TicketSubmission = {
  subject: string; description: string; reporterName: string | null; reporterEmail: string;
  category: string; priority: string; actor: string;
  details?: { company: string; mobile: string; attachment?: TicketAttachment };
};

async function createTicket(input: TicketSubmission) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const number = "TKT-" + randomUUID().toUpperCase();
    const result = await client.query(`INSERT INTO admin_support_tickets(ticket_number,subject,description,reporter_name,reporter_email,category,priority)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [number, input.subject, input.description, input.reporterName, input.reporterEmail, input.category, input.priority]);
    const ticket = result.rows[0];
    if (input.details) {
      const file = input.details.attachment;
      await client.query(`INSERT INTO support_ticket_submission_details(ticket_id,company_name,mobile_number,attachment_name,attachment_type,attachment_data)
        VALUES ($1,$2,$3,$4,$5,$6)`, [ticket.id, input.details.company, input.details.mobile, file?.name ?? null,
          file?.type ?? null, file?.data ?? null]);
    }
    await event(client, ticket.id, "created", input.description, input.actor);
    await email(client, ticket, "Your support ticket has been created.");
    await client.query("COMMIT");
    return ticket;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

// Public intake creates a new ticket without associating an unverified company with an existing tenant.
publicSupportRouter.post("/tickets", async (req, res) => {
  const body = req.body ?? {};
  const text = (value: unknown, max: number): string | null =>
    typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
  const name = text(body.customerName, 200), company = text(body.companyName, 200);
  const address = text(body.email, 254), mobile = text(body.mobile, 40);
  const subject = text(body.subject, 200), description = text(body.description, 20000);
  const category = text(body.category, 30), priority = text(body.priority, 20);
  if (!name || !company || !address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || !mobile ||
      mobile.replace(/\D/g, "").length < 7 || !subject || !description ||
      !category || !["general", "billing", "technical", "feature"].includes(category) || !priority || !priorities.has(priority)) {
    res.status(400).json({ error: "Complete all required fields with a valid email, mobile number, category and priority." }); return;
  }
  let attachment: TicketAttachment | undefined;
  if (body.attachment != null) {
    const file = body.attachment;
    const fileName = text(file.name, 200);
    const encoded = typeof file.base64 === "string" ? file.base64 : "";
    if (!fileName || !encoded || encoded.length > 6990508 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
      res.status(400).json({ error: "Choose a file up to 5 MB." }); return;
    }
    const data = Buffer.from(encoded, "base64");
    if (!data.length || data.length > 5 * 1024 * 1024) { res.status(400).json({ error: "Choose a file up to 5 MB." }); return; }
    attachment = { name: fileName, type: text(file.type, 100) ?? "application/octet-stream", data };
  }
  try {
    const ticket = await createTicket({ subject, description, reporterName: name, reporterEmail: address,
      category, priority, actor: "Customer", details: { company, mobile, attachment } });
    res.status(201).json({ ticketNumber: ticket.ticket_number });
  } catch { res.status(503).json({ error: "Could not submit your ticket. Please try again." }); }
});

router.get("/staff", async (_req, res) => {
  try {
    const result = await pool.query("SELECT username, display_name FROM super_admins WHERE is_active=true ORDER BY display_name,username");
    res.json({ data: result.rows });
  } catch { res.status(503).json({ error: "Could not load support staff" }); }
});

router.get("/analytics", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status IN ('open','in_progress','waiting_for_customer'))::int AS pending,
        count(*) FILTER (WHERE status IN ('resolved','closed'))::int AS resolved,
        count(*) FILTER (WHERE status IN ('open','in_progress','waiting_for_customer')
          AND created_at < NOW()-($1 * INTERVAL '1 hour'))::int AS overdue
      FROM admin_support_tickets
    `, [overdueHours]);
    res.json({ data: { ...result.rows[0], overdueHours } });
  } catch { res.status(503).json({ error: "Could not load ticket analytics" }); }
});

router.get("/tickets", async (req, res) => {
  try {
    const search = String(req.query.search ?? "").trim().slice(0, 200);
    const status = String(req.query.status ?? "");
    const priority = String(req.query.priority ?? "");
    const page = Math.max(1, Math.min(100000, parseInt(String(req.query.page ?? "1")) || 1));
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (search) { params.push("%" + search + "%"); conditions.push("(t.subject ILIKE $" + params.length + " OR t.ticket_number ILIKE $" + params.length + " OR t.reporter_email ILIKE $" + params.length + ")"); }
    if (statuses.has(status)) { params.push(status); conditions.push("t.status=$" + params.length); }
    if (storedPriorities.has(priority)) { params.push(priority); conditions.push("t.priority=$" + params.length); }
    const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
    const count = await pool.query("SELECT count(*)::int AS total FROM admin_support_tickets t" + where, params);
    const rows = await pool.query(`SELECT t.*, o.name AS org_name,
      (SELECT min(e.created_at) FROM support_workspace_events e WHERE e.ticket_id=t.id AND e.kind='reply') AS first_response_at,
      (SELECT max(e.created_at) FROM support_workspace_events e WHERE e.ticket_id=t.id AND e.kind='status'
        AND e.details->>'status' IN ('resolved','closed')) AS resolved_at
      FROM admin_support_tickets t LEFT JOIN organizations o ON o.id=t.org_id` + where +
      " ORDER BY t.updated_at DESC, t.id DESC LIMIT 50 OFFSET $" + (params.length + 1), [...params, (page - 1) * 50]);
    res.json({ data: rows.rows, total: count.rows[0].total, page });
  } catch { res.status(503).json({ error: "Could not load tickets" }); }
});

router.get("/tickets/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid ticket" }); return; }
    const ticket = await pool.query(`SELECT t.*,o.name AS org_name,d.company_name,d.mobile_number,d.attachment_name
      FROM admin_support_tickets t LEFT JOIN organizations o ON o.id=t.org_id
      LEFT JOIN support_ticket_submission_details d ON d.ticket_id=t.id WHERE t.id=$1`, [id]);
    if (!ticket.rows.length) { res.status(404).json({ error: "Ticket not found" }); return; }
    const events = await pool.query("SELECT * FROM support_workspace_events WHERE ticket_id=$1 ORDER BY created_at,id", [id]);
    res.json({ data: { ticket: ticket.rows[0], events: events.rows } });
  } catch { res.status(503).json({ error: "Could not load ticket history" }); }
});

router.get("/tickets/:id/attachment", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid ticket" }); return; }
  try {
    const result = await pool.query("SELECT attachment_name,attachment_data FROM support_ticket_submission_details WHERE ticket_id=$1", [id]);
    const file = result.rows[0];
    if (!file?.attachment_data) { res.status(404).json({ error: "Attachment not found" }); return; }
    res.attachment(file.attachment_name || "attachment");
    res.type("application/octet-stream").send(file.attachment_data);
  } catch { res.status(503).json({ error: "Could not load attachment" }); }
});

router.post("/tickets", async (req: AdminRequest, res) => {
  const { subject, description, reporterName, reporterEmail, category, priority } = req.body ?? {};
  if (typeof subject !== "string" || !subject.trim() || subject.length > 200 ||
      typeof description !== "string" || !description.trim() || description.length > 20000 ||
      typeof reporterEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reporterEmail) ||
      !priorities.has(priority) || typeof category !== "string" || !category.trim() || category.length > 100) {
    res.status(400).json({ error: "Provide a subject, description, email, category and valid priority" }); return;
  }
  try {
    const ticket = await createTicket({ subject: subject.trim(), description: description.trim(),
      reporterName: typeof reporterName === "string" ? reporterName.slice(0, 200) : null,
      reporterEmail: reporterEmail.trim(), category: category.trim(), priority, actor: req.admin!.username });
    res.status(201).json({ data: ticket });
  } catch {
    res.status(503).json({ error: "Could not create ticket" });
  }
});

router.patch("/tickets/:id", async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const { status, priority, assignedTo, resolution } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || !statuses.has(status) || !storedPriorities.has(priority) ||
      !(assignedTo == null || typeof assignedTo === "string") ||
      !(resolution == null || typeof resolution === "string" && resolution.length <= 20000)) {
    res.status(400).json({ error: "Invalid ticket changes" }); return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const previous = await client.query("SELECT * FROM admin_support_tickets WHERE id=$1 FOR UPDATE", [id]);
    const old = previous.rows[0];
    if (!old) { await client.query("ROLLBACK"); res.status(404).json({ error: "Ticket not found" }); return; }
    if (assignedTo && assignedTo !== old.assigned_to) {
      const staff = await client.query("SELECT username FROM super_admins WHERE username=$1 AND is_active=true", [assignedTo]);
      if (!staff.rows.length) { await client.query("ROLLBACK"); res.status(400).json({ error: "Select an active staff member" }); return; }
    }
    const result = await client.query(`UPDATE admin_support_tickets SET status=$1,priority=$2,assigned_to=$3,resolution=$4,updated_at=NOW()
      WHERE id=$5 RETURNING *`, [status, priority, assignedTo || null, resolution || null, id]);
    const ticket = result.rows[0];
    if (old.status !== status) {
      await event(client, id, "status", "Status changed to " + status.replaceAll("_", " "), req.admin!.username, { status, previous: old.status });
      await email(client, ticket, "Your ticket status changed to " + status.replaceAll("_", " ") + ".");
    }
    if (old.priority !== priority || old.assigned_to !== (assignedTo || null) || old.resolution !== (resolution || null)) {
      await event(client, id, "update", "Ticket details updated", req.admin!.username, { priority, assignedTo: assignedTo || null });
    }
    await client.query("COMMIT"); res.json({ data: ticket });
  } catch {
    await client.query("ROLLBACK").catch(() => undefined); res.status(503).json({ error: "Could not update ticket" });
  } finally { client.release(); }
});

router.post("/tickets/:id/messages", async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const { kind, body } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || !["reply", "note"].includes(kind) ||
      typeof body !== "string" || !body.trim() || body.length > 20000) {
    res.status(400).json({ error: "Enter a valid message" }); return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM admin_support_tickets WHERE id=$1 FOR UPDATE", [id]);
    const ticket = result.rows[0];
    if (!ticket) { await client.query("ROLLBACK"); res.status(404).json({ error: "Ticket not found" }); return; }
    await event(client, id, kind, body.trim(), req.admin!.username);
    await client.query("UPDATE admin_support_tickets SET updated_at=NOW() WHERE id=$1", [id]);
    if (kind === "reply") await email(client, ticket, body.trim());
    await client.query("COMMIT"); res.status(201).json({ success: true });
  } catch {
    await client.query("ROLLBACK").catch(() => undefined); res.status(503).json({ error: "Could not save message" });
  } finally { client.release(); }
});

export default router;
