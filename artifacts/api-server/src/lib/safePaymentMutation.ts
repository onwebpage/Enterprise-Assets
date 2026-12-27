import { pool } from "@workspace/db";
import type { AuthRequest } from "../middlewares/auth";
import { cents, formatCents } from "./accountingMath";

export class PaymentMutationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Patch = { amount?: string; paymentDate?: string; method?: string; reference?: string | null; notes?: string | null };
type Kind = "ar" | "ap";
const names = {
  ar: { payment: "ar_payments", header: "ar_invoices", fk: "invoice_id", open: "sent" },
  ap: { payment: "ap_payments", header: "ap_bills", fk: "bill_id", open: "received" },
} as const;
function camel(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
}
export async function mutateSubledgerPayment(kind: Kind, req: AuthRequest, id: number, patch: Patch | null) {
  const orgId = req.user?.orgId;
  if (!orgId) throw new PaymentMutationError(403, "Select a company first");
  const n = names[kind];
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [payment] } = await c.query(`SELECT * FROM ${n.payment} WHERE id=$1 AND org_id=$2 FOR UPDATE`, [id, orgId]);
    if (!payment) throw new PaymentMutationError(404, "Payment not found");
    const { rows: [linked] } = await c.query("SELECT id FROM finance_subledger_postings WHERE org_id=$1 AND source_type=$2 AND source_id=$3", [orgId, `${kind}_payment`, id]);
    if (linked) throw new PaymentMutationError(409, "Posted payment requires a journal reversal");
    if (kind === "ap") {
      const { rows: [proposal] } = await c.query("SELECT id FROM finance_payment_proposal_lines WHERE payment_id=$1", [id]);
      if (proposal) throw new PaymentMutationError(409, "Approved proposal payment cannot be changed");
    }
    const { rows: [header] } = await c.query(`SELECT * FROM ${n.header} WHERE id=$1 AND org_id=$2 FOR UPDATE`, [payment[n.fk], orgId]);
    if (!header) throw new PaymentMutationError(409, "Source invoice or bill is missing");
    const oldAmount = cents(payment.amount);
    const newAmount = patch?.amount === undefined ? oldAmount : cents(patch.amount);
    if (patch && newAmount <= 0n) throw new PaymentMutationError(422, "Payment amount must be positive");
    const newPaid = cents(header.amount_paid) - oldAmount + (patch ? newAmount : 0n);
    const total = cents(header.total_amount);
    if (newPaid < 0n || newPaid > total) throw new PaymentMutationError(409, "Payment adjustment exceeds document balance");
    if (!patch || newAmount !== oldAmount) {
      const status = header.status === "void" ? "void" : newPaid === total ? "paid" : newPaid > 0n ? "partial" : n.open;
      await c.query(`UPDATE ${n.header} SET amount_paid=$2,status=$3,updated_at=now() WHERE id=$1`, [header.id, formatCents(newPaid), status]);
    }
    let result: unknown;
    if (patch) {
      const fields: string[] = [];
      const values: unknown[] = [id];
      const changes: [keyof Patch, string][] = [["amount", "amount"], ["paymentDate", "payment_date"], ["method", "method"], ["reference", "reference"], ["notes", "notes"]];
      for (const [key, column] of changes) if (patch[key] !== undefined) { values.push(key === "amount" ? formatCents(newAmount) : patch[key]); fields.push(`${column}=$${values.length}`); }
      if (fields.length) {
        const { rows: [updated] } = await c.query(`UPDATE ${n.payment} SET ${fields.join(",")} WHERE id=$1 RETURNING *`, values);
        result = camel(updated);
      } else result = camel(payment);
    } else {
      await c.query(`DELETE FROM ${n.payment} WHERE id=$1`, [id]);
      result = { id };
    }
    await c.query("INSERT INTO audit_logs (org_id,user_id,user_email,user_name,module,action,entity_type,entity_id,description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [orgId, req.user!.userId, req.user!.email, req.user!.email, kind === "ar" ? "Accounts Receivable" : "Accounts Payable", patch ? "edit" : "delete", `${kind}_payment`, id, patch ? "Payment changed" : "Payment deleted"]);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally { c.release(); }
}
