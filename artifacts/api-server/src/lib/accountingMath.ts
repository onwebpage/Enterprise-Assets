export type AccountingLine = {
  debit: string;
  credit: string;
  transactionAmount: string;
  exchangeRate: string;
};

export function cents(value: string): bigint {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value))
    throw new Error("Invalid monetary amount");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}

export function formatCents(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function convertedCents(
  transactionAmount: string,
  exchangeRate: string,
): bigint {
  if (!/^\d+(?:\.\d{1,8})?$/.test(exchangeRate))
    throw new Error("Invalid exchange rate");
  const [whole, fraction = ""] = exchangeRate.split(".");
  const rate =
    BigInt(whole) * 100000000n + BigInt((fraction + "00000000").slice(0, 8));
  const amount = cents(transactionAmount);
  if (rate <= 0n || amount <= 0n)
    throw new Error("Invalid transaction amount or exchange rate");
  return (amount * rate + 50000000n) / 100000000n;
}

export function journalTotals(lines: AccountingLine[]): {
  debit: bigint;
  credit: bigint;
} {
  if (lines.length < 2) throw new Error("At least two lines are required");
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    const d = cents(line.debit);
    const c = cents(line.credit);
    if (d > 0n === c > 0n)
      throw new Error("Each line must have exactly one positive side");
    if (convertedCents(line.transactionAmount, line.exchangeRate) !== d + c) {
      throw new Error("Invalid transaction amount or exchange rate");
    }
    debit += d;
    credit += c;
  }
  if (debit !== credit)
    throw new Error("Debits and credits must balance exactly");
  return { debit, credit };
}

export function nextAccrualDate(
  current: string,
  anchor: string,
  months: 1 | 3,
): string {
  const currentDate = new Date(`${current}T00:00:00Z`);
  const anchorDay = Number(anchor.slice(8, 10));
  const nextMonth = new Date(
    Date.UTC(
      currentDate.getUTCFullYear(),
      currentDate.getUTCMonth() + months,
      1,
    ),
  );
  const lastDay = new Date(
    Date.UTC(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1, 0),
  ).getUTCDate();
  nextMonth.setUTCDate(Math.min(anchorDay, lastDay));
  return nextMonth.toISOString().slice(0, 10);
}

export function yearEndLines(
  accounts: {
    id: number;
    code: string;
    name: string;
    debit: string;
    credit: string;
  }[],
  retainedAccountId: number,
  currency: string,
) {
  const lines: {
    accountId: number;
    debit: string;
    credit: string;
    currency: string;
    transactionAmount: string;
    exchangeRate: string;
    description: string;
  }[] = [];
  let net = 0n;
  for (const account of accounts) {
    const balance = cents(account.debit) - cents(account.credit);
    if (balance === 0n) continue;
    net += balance;
    const amount = formatCents(balance < 0n ? -balance : balance);
    lines.push({
      accountId: account.id,
      debit: balance < 0n ? amount : "0",
      credit: balance > 0n ? amount : "0",
      currency,
      transactionAmount: amount,
      exchangeRate: "1",
      description: `Close ${account.code} ${account.name}`,
    });
  }
  if (!lines.length)
    throw new Error("There is no income or expense activity to close");
  if (net !== 0n) {
    const amount = formatCents(net < 0n ? -net : net);
    lines.push({
      accountId: retainedAccountId,
      debit: net > 0n ? amount : "0",
      credit: net < 0n ? amount : "0",
      currency,
      transactionAmount: amount,
      exchangeRate: "1",
      description: "Transfer net income to retained earnings",
    });
  }
  journalTotals(lines);
  return lines;
}
