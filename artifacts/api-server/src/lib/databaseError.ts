/** Recognize connection and pooler failures through Drizzle's wrapped causes. */
export function isDatabaseUnavailable(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const value = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof value.code === "string" && [
      "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "EHOSTUNREACH",
      "57P01", "57P02", "57P03", "53300", "08000", "08001", "08003", "08004", "08006",
    ].includes(value.code)) return true;
    if (value.code === "XX000" && typeof value.message === "string" && /tenant(?:\s+or\s+|\/)user\b.*not found/i.test(value.message)) return true;
    current = value.cause;
  }
  return false;
}
