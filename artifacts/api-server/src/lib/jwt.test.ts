import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolveJwtSecret } from "./jwt";

test("uses a development fallback outside production", () => {
  assert.equal(resolveJwtSecret(undefined, "development"), "dev-secret-change-in-production");
});

test("requires a configured secret in production", () => {
  assert.throws(() => resolveJwtSecret(undefined, "production"), /SESSION_SECRET/);
  assert.throws(
    () => resolveJwtSecret("dev-secret-change-in-production", "production"),
    /SESSION_SECRET/,
  );
});

test("accepts an explicitly configured production secret", () => {
  assert.equal(resolveJwtSecret("configured-secret", "production"), "configured-secret");
});
