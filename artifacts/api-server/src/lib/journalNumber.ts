import { journalEntries } from "@workspace/db";
import { eq, isNull, sql } from "drizzle-orm";

/** Call inside the journal transaction so all writers serialize numbering per company. */
export async function nextJournalNumber(
  tx: any,
  orgId: number | null,
): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(19018, ${orgId ?? 0})`);
  const [row] = await tx
    .select({
      max: sql<string>`coalesce(max(substring(${journalEntries.entryNumber} from '^JE-([0-9]+)$')::bigint), 0)::text`,
    })
    .from(journalEntries)
    .where(
      orgId === null
        ? isNull(journalEntries.orgId)
        : eq(journalEntries.orgId, orgId),
    );
  return `JE-${String(BigInt(row?.max ?? "0") + 1n).padStart(4, "0")}`;
}
