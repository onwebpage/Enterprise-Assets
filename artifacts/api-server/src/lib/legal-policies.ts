import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import type { PolicyDocument } from "./legal-html";

export const policySlugs = new Set([
  "terms-conditions", "privacy-policy", "refund-policy", "cancellation-policy", "cookie-policy",
  "subscription-billing", "acceptable-use", "data-processing-agreement", "information-security",
  "data-retention-policy", "service-level-agreement", "intellectual-property", "account-security",
  "third-party-integration", "disclaimer", "grievance-redressal", "legal-notice-contact",
  "refund-cancellation", "security-policy",
]);

export type PolicyRevision = {
  id: string; slug: string; document: PolicyDocument; publishedAt: string; publishedBy: string;
};

export function validPolicy(value: unknown): value is PolicyDocument {
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
  const date = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  return text(d.title, 150) && text(d.eyebrow, 150) && text(d.summary, 1000) &&
    date(d.updated) && (d.effective === undefined || date(d.effective)) &&
    (d.metaDescription === undefined || text(d.metaDescription, 320)) &&
    Array.isArray(d.sections) && d.sections.length > 0 && d.sections.length <= 80 &&
    d.sections.every(s => s && text(s.heading, 250) && Array.isArray(s.paragraphs) &&
      s.paragraphs.length <= 100 && s.paragraphs.every((p: unknown) => text(p, 12000)) &&
      (s.bullets === undefined || (Array.isArray(s.bullets) && s.bullets.length <= 100 &&
        s.bullets.every((p: unknown) => text(p, 4000)))) &&
      (s.paragraphs.length > 0 || (Array.isArray(s.bullets) && s.bullets.length > 0))) &&
    JSON.stringify(d).length <= 100000;
}

export async function readPolicyRevisions(slug?: string): Promise<PolicyRevision[]> {
  const result = await pool.query(
    "SELECT key, value, updated_at, updated_by FROM admin_system_settings WHERE category=$1 AND key LIKE 'legalrev_%' ORDER BY updated_at DESC, key DESC",
    ["legal_policy_revision"],
  );
  const revisions: PolicyRevision[] = [];
  for (const row of result.rows) {
    try {
      const payload = JSON.parse(row.value);
      if (policySlugs.has(payload.slug) && (!slug || payload.slug === slug) && validPolicy(payload.document)) {
        revisions.push({ id: row.key, slug: payload.slug, document: payload.document,
          publishedAt: new Date(row.updated_at).toISOString(), publishedBy: row.updated_by ?? "" });
      }
    } catch { /* Ignore unrelated or malformed settings. */ }
  }
  return revisions;
}

export async function publishPolicy(slug: string, document: PolicyDocument, username: string) {
  const id = "legalrev_" + randomUUID().replaceAll("-", "");
  await pool.query(
    "INSERT INTO admin_system_settings (key, value, category, description, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,NOW())",
    [id, JSON.stringify({ slug, document }), "legal_policy_revision", "Published legal policy revision", username],
  );
  return id;
}
