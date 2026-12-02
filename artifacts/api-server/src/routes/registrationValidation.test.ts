import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validateRegistrationDetails } from "./registrationValidation";

test("rejects absent and non-object registration payloads", () => {
  assert.equal(validateRegistrationDetails(null).success, false);
  assert.equal(validateRegistrationDetails([]).success, false);
  assert.equal(validateRegistrationDetails("registration").success, false);
});

test("rejects non-string fields instead of treating them as server failures", () => {
  const result = validateRegistrationDetails({
    email: "person@example.com",
    password: 12345678,
    firstName: "Ada",
    lastName: "Lovelace",
  });

  assert.deepEqual(result, {
    success: false,
    error: "First name, last name, email, and password must be valid text",
  });
});

test("normalizes valid account and company details", () => {
  const result = validateRegistrationDetails({
    email: "  Person@Example.com ",
    password: "a-secure-password",
    firstName: " Ada ",
    lastName: " Lovelace ",
    companyName: " Analytical Engines ",
  });

  assert.deepEqual(result, {
    success: true,
    data: {
      email: "person@example.com",
      password: "a-secure-password",
      firstName: "Ada",
      lastName: "Lovelace",
      companyName: "Analytical Engines",
    },
  });
});

test("rejects bcrypt passwords exceeding its 72-byte input limit", () => {
  const result = validateRegistrationDetails({
    email: "person@example.com",
    password: "é".repeat(37),
    firstName: "Ada",
    lastName: "Lovelace",
  });

  assert.deepEqual(result, {
    success: false,
    error: "Password must be 72 bytes or fewer",
  });
});

test("rejects oversized company names", () => {
  const result = validateRegistrationDetails({
    email: "person@example.com",
    password: "a-secure-password",
    firstName: "Ada",
    lastName: "Lovelace",
    companyName: "C".repeat(161),
  });

  assert.deepEqual(result, {
    success: false,
    error: "Company name must be 160 characters or fewer",
  });
});
