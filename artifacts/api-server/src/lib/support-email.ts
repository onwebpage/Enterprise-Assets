import { pool } from "@workspace/db";

let running = false;

// Delivery is enabled only when the deployment supplies a mail provider.
export async function deliverSupportEmails() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.SUPPORT_EMAIL_FROM;
  if (!key || !from || running) return;
  running = true;
  try {
    const batch = await pool.query(`
      UPDATE support_email_outbox SET attempts=attempts+1, next_attempt_at=NOW()+INTERVAL '5 minutes'
      WHERE id IN (
        SELECT id FROM support_email_outbox WHERE state='pending' AND next_attempt_at<=NOW()
        ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
      ) RETURNING *
    `);
    for (const mail of batch.rows) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
            "Idempotency-Key": "support-email-" + mail.id },
          body: JSON.stringify({ from, to: [mail.recipient], subject: mail.subject, text: mail.body }),
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error("Delivery failed");
        await pool.query("UPDATE support_email_outbox SET state='delivered', delivered_at=NOW() WHERE id=$1", [mail.id]);
      } catch {
        await pool.query(`UPDATE support_email_outbox SET state=CASE WHEN attempts>=8 THEN 'failed' ELSE 'pending' END,
          next_attempt_at=NOW()+INTERVAL '15 minutes' WHERE id=$1`, [mail.id]);
      }
    }
  } finally { running = false; }
}

export function startSupportEmailDelivery() {
  if (!process.env.RESEND_API_KEY || !process.env.SUPPORT_EMAIL_FROM) return;
  const timer = setInterval(() => { void deliverSupportEmails().catch(() => undefined); }, 30000);
  timer.unref();
  void deliverSupportEmails().catch(() => undefined);
}
