export const GST_PORTAL_ADAPTER_AVAILABLE = false;
export const GST_PORTAL_UNAVAILABLE_MESSAGE = "No request was sent. This deployment has no authorized GSTN/GSP submission adapter; configure a contracted provider and deploy its verified adapter before uploading.";

export type ProviderCredentialValidation = { success: true; providerName: string; credentialBundle: Record<string, unknown> } | { success: false; error: string };

/** Validates the provider's opaque credential bundle without interpreting or logging its secret fields. */
export function validateProviderCredentialBundle(providerNameInput: unknown, credentialsJsonInput: unknown): ProviderCredentialValidation {
  const providerName = typeof providerNameInput === "string" ? providerNameInput.trim() : "";
  const credentialsJson = typeof credentialsJsonInput === "string" ? credentialsJsonInput.trim() : "";
  if (providerName.length < 2 || providerName.length > 120 || /[\r\n]/.test(providerName)) {
    return { success: false, error: "Enter the name of the organization's contracted GST Suvidha Provider." };
  }
  if (!credentialsJson || Buffer.byteLength(credentialsJson, "utf8") > 16_384) {
    return { success: false, error: "Enter the provider-issued credential bundle (maximum 16 KB)." };
  }
  let credentialBundle: unknown;
  try { credentialBundle = JSON.parse(credentialsJson); } catch {
    return { success: false, error: "Provider credentials must be valid JSON in the exact format supplied by the contracted provider." };
  }
  if (!credentialBundle || typeof credentialBundle !== "object" || Array.isArray(credentialBundle) || Object.keys(credentialBundle).length === 0) {
    return { success: false, error: "Provider credentials must be a non-empty JSON object." };
  }
  return { success: true, providerName, credentialBundle: credentialBundle as Record<string, unknown> };
}
