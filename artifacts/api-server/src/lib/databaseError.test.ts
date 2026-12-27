import test from "node:test";
import assert from "node:assert/strict";
import { isDatabaseUnavailable } from "./databaseError";

test("recognizes a wrapped Supabase pooler tenant failure", () => {
  const cause = Object.assign(new Error("Tenant or user not found"), { code: "XX000" });
  assert.equal(isDatabaseUnavailable(new Error("query failed", { cause })), true);
});

test("does not classify application errors as database outages", () => {
  assert.equal(isDatabaseUnavailable(new Error("invalid password")), false);
  assert.equal(isDatabaseUnavailable(Object.assign(new Error("invalid SQL"), { code: "42601" })), false);
});
