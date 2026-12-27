import { cents, formatCents } from "./accountingMath";

function labeled(text: string, label: RegExp): string | null {
  const line = text.split(/\r?\n/).find(row => label.test(row));
  return line?.replace(label, "").replace(/^\s*[:#\-]?\s*/, "").trim() || null;
}
function normalizedDate(raw: string | null): string | null {
  if (!raw) return null;
  const value = raw.trim();
  const match = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(value);
  const iso = match ? `${match[3]}-${match[2]}-${match[1]}` : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === iso ? iso : null;
}
function money(raw: string | null): string | null {
  if (!raw) return null;
  const match = /(?:₹|Rs\.?|INR|\$|USD)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(raw);
  if (!match) return null;
  const value = match[1].replace(/,/g, "");
  try { return formatCents(cents(value)); }
  catch { return null; }
}
export function extractInvoiceText(text: string) {
  const number = labeled(text, /^\s*(?:invoice\s*(?:number|no\.?|#)|bill\s*(?:number|no\.?|#))\s*/i);
  const issueDate = normalizedDate(labeled(text, /^\s*(?:invoice\s*date|bill\s*date|issue\s*date)\s*/i));
  const dueDate = normalizedDate(labeled(text, /^\s*due\s*date\s*/i));
  const subtotal = money(labeled(text, /^\s*(?:sub\s*total|net\s*amount)\s*/i));
  const taxAmount = money(labeled(text, /^\s*(?:tax(?:\s*amount)?|gst(?:\s*amount)?)\s*/i)) ?? "0.00";
  const totalAmount = money(labeled(text, /^\s*(?:grand\s*total|total(?:\s*amount)?)\s*/i));
  const issues: string[] = [];
  if (!number) issues.push("Invoice number not found");
  if (!issueDate) issues.push("Issue date not found or invalid");
  if (!dueDate) issues.push("Due date not found or invalid");
  if (!subtotal) issues.push("Subtotal not found");
  if (!totalAmount) issues.push("Total not found");
  if (issueDate && dueDate && dueDate < issueDate) issues.push("Due date precedes issue date");
  if (subtotal && totalAmount && cents(subtotal)+cents(taxAmount) !== cents(totalAmount)) issues.push("Subtotal plus tax does not equal total");
  return { billNumber: number, issueDate, dueDate, subtotal, taxAmount, totalAmount, issues, valid: issues.length === 0 };
}
