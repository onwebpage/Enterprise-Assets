export const legalLinks = [
  { label: "Terms & Conditions", slug: "terms-conditions" },
  { label: "Privacy Policy", slug: "privacy-policy" },
  { label: "Refund Policy", slug: "refund-policy" },
  { label: "Cancellation Policy", slug: "cancellation-policy" },
  { label: "Cookie Policy", slug: "cookie-policy" },
  { label: "Subscription & Billing", slug: "subscription-billing" },
  { label: "Acceptable Use Policy", slug: "acceptable-use" },
  { label: "Data Processing Agreement (DPA)", slug: "data-processing-agreement" },
  { label: "Information Security Policy", slug: "information-security" },
  { label: "Data Retention Policy", slug: "data-retention-policy" },
  { label: "Service Level Agreement (SLA)", slug: "service-level-agreement" },
  { label: "Intellectual Property Policy", slug: "intellectual-property" },
  { label: "Account Security Policy", slug: "account-security" },
  { label: "Third-Party Integration Policy", slug: "third-party-integration" },
  { label: "Disclaimer", slug: "disclaimer" },
  { label: "Grievance Redressal", slug: "grievance-redressal" },
  { label: "Legal Notice / Contact", slug: "legal-notice-contact" },
] as const;

export type LegalSlug = typeof legalLinks[number]["slug"];
export type LegalSection = { heading: string; paragraphs: string[]; bullets?: string[] };
export type LegalDocument = {
  title: string;
  eyebrow: string;
  summary: string;
  updated: string;
  effective?: string;
  metaDescription?: string;
  sections: LegalSection[];
};
