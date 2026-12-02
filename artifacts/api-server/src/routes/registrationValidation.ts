export interface RegistrationDetails {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  companyName?: string;
}

export type RegistrationValidation =
  | { success: true; data: RegistrationDetails }
  | { success: false; error: string };

export function validateRegistrationDetails(body: unknown): RegistrationValidation {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { success: false, error: "Registration details are required" };
  }

  const details = body as Record<string, unknown>;
  const { email, password, firstName, lastName, companyName } = details;
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    typeof firstName !== "string" ||
    typeof lastName !== "string" ||
    (companyName !== undefined && typeof companyName !== "string")
  ) {
    return {
      success: false,
      error: "First name, last name, email, and password must be valid text",
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedFirstName = firstName.trim();
  const normalizedLastName = lastName.trim();
  const normalizedCompanyName = companyName?.trim();

  if (!normalizedEmail || !normalizedFirstName || !normalizedLastName || password.length === 0) {
    return {
      success: false,
      error: "First name, last name, email, and password are required",
    };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return { success: false, error: "Enter a valid email address" };
  }

  if (normalizedEmail.length > 254) {
    return { success: false, error: "Email address must be 254 characters or fewer" };
  }

  if (password.length < 8) {
    return { success: false, error: "Password must be at least 8 characters" };
  }

  if (Buffer.byteLength(password, "utf8") > 72) {
    return { success: false, error: "Password must be 72 bytes or fewer" };
  }

  if (normalizedFirstName.length > 80 || normalizedLastName.length > 80) {
    return { success: false, error: "Names must be 80 characters or fewer" };
  }

  if ((normalizedCompanyName?.length ?? 0) > 160) {
    return { success: false, error: "Company name must be 160 characters or fewer" };
  }

  return {
    success: true,
    data: {
      email: normalizedEmail,
      password,
      firstName: normalizedFirstName,
      lastName: normalizedLastName,
      companyName: normalizedCompanyName,
    },
  };
}
