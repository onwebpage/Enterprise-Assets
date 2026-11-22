import assert from "node:assert/strict";
import { GST_PORTAL_ADAPTER_AVAILABLE, GST_PORTAL_UNAVAILABLE_MESSAGE, validateProviderCredentialBundle } from "../../api-server/src/lib/gstPortalIntegration";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "../../api-server/src/lib/integrationSecrets";

const valid = validateProviderCredentialBundle("Authorized Provider Ltd", '{"client_id":"provider-client","client_secret":"secret-value"}');
assert.equal(valid.success, true);
assert.equal(validateProviderCredentialBundle(" ", "{} ").success, false, "provider name is mandatory");
assert.equal(validateProviderCredentialBundle("Provider", "not-json").success, false, "malformed credentials are rejected");
assert.equal(validateProviderCredentialBundle("Provider", "[]").success, false, "credential bundle must be an object");
assert.equal(validateProviderCredentialBundle("Provider", "{}").success, false, "empty credential bundles are rejected");
assert.equal(validateProviderCredentialBundle("Provider", `{"credential":"${"x".repeat(16_384)}"}`).success, false, "oversized credentials are rejected");
console.log("PASS provider credential input validation");

process.env.INTEGRATION_ENCRYPTION_KEY = "test-only-integration-encryption-key";
const secret = "{\"client_secret\":\"never-return-this\"}";
const encrypted = encryptIntegrationSecret(secret);
assert.notEqual(encrypted, secret);
assert.equal(encrypted.includes("never-return-this"), false);
assert.equal(decryptIntegrationSecret(encrypted), secret);
process.env.INTEGRATION_ENCRYPTION_KEY = "different-test-key";
assert.throws(() => decryptIntegrationSecret(encrypted), "wrong encryption key must fail closed");
console.log("PASS integration credentials encrypt at rest and reject an invalid decryption key");

assert.equal(GST_PORTAL_ADAPTER_AVAILABLE, false);
assert.match(GST_PORTAL_UNAVAILABLE_MESSAGE, /No request was sent/);
assert.match(GST_PORTAL_UNAVAILABLE_MESSAGE, /authorized GSTN\/GSP submission adapter/);
console.log("PASS upload is fail-closed when no authorized GSTN/GSP adapter is installed");
