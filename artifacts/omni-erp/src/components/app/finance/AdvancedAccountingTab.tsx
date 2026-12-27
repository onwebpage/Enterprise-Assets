import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/auth";

type Ledger = {
  id: number;
  code: string;
  name: string;
  gaap: string;
  currency: string;
  is_primary: boolean;
  requires_approval: boolean;
};
type Account = { id: number; code: string; name: string; type: string };
type Entry = {
  id: number;
  entry_date: string;
  memo: string;
  reference: string | null;
  status: string;
  ledger_code: string;
  created_by: number;
};
type Balance = {
  account_id: number;
  code: string;
  name: string;
  type: string;
  debit: string;
  credit: string;
  balance: string;
};
type JournalLine = {
  source: string;
  entry_id: string;
  entry_date: string;
  reference: string | null;
  memo: string;
  account_code: string;
  account_name: string;
  debit: string;
  credit: string;
  currency: string;
};
type Accrual = {
  id: number;
  name: string;
  amount: string;
  frequency: string;
  next_date: string;
  active: boolean;
};
type Permissions = { canView: boolean; canCreate: boolean; canEdit: boolean };
type CloseMonitor = {
  legacyDrafts: number;
  advancedPending: { status: string; count: number }[];
  unresolvedIntercompany: number;
  draftRevaluations: number;
  dueAccruals: number;
  periods: {
    id: number;
    name: string;
    status: string;
    end_date: string;
    is_year_end: boolean;
  }[];
};
type Consolidation = {
  id: number;
  ledger_code: string;
  as_of_date: string;
  currency: string;
  entity_count: number;
  total_debit: string;
  total_credit: string;
};
type Line = { accountId: string; side: "debit" | "credit"; amount: string };
const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
};
const field =
  "h-9 rounded-md border border-white/10 bg-[#10182b] px-3 text-sm text-white outline-none focus:border-blue-500";
const emptyLine = (side: Line["side"]): Line => ({
  accountId: "",
  side,
  amount: "",
});
const toCents = (value: string) => {
  const [whole, fraction = ""] = value.split(".");
  return (
    BigInt(whole) * 100n +
    (whole.startsWith("-") ? -1n : 1n) * BigInt((fraction + "00").slice(0, 2))
  );
};
const moneyCents = (value: bigint) => {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${(absolute / 100n).toLocaleString()}.${String(absolute % 100n).padStart(2, "0")}`;
};
const money = (value: string | number) => moneyCents(toCents(String(value)));

export default function AdvancedAccountingTab() {
  const { user } = useAuth();
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [accruals, setAccruals] = useState<Accrual[]>([]);
  const [monitor, setMonitor] = useState<CloseMonitor | null>(null);
  const [consolidations, setConsolidations] = useState<Consolidation[]>([]);
  const [permissions, setPermissions] = useState<Permissions>({
    canView: false,
    canCreate: false,
    canEdit: false,
  });
  const [ledgerId, setLedgerId] = useState("");
  const [asOf, setAsOf] = useState(today());
  const [balances, setBalances] = useState<Balance[]>([]);
  const [journal, setJournal] = useState<JournalLine[]>([]);
  const [journalPage, setJournalPage] = useState(1);
  const [yearEndPeriodId, setYearEndPeriodId] = useState("");
  const [retainedAccountId, setRetainedAccountId] = useState("");
  const [totals, setTotals] = useState<{
    debit: string;
    credit: string;
    balanced: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newLedger, setNewLedger] = useState({
    code: "",
    name: "",
    gaap: "IFRS",
    currency: "INR",
    requiresApproval: true,
  });
  const [memo, setMemo] = useState("");
  const [entryDate, setEntryDate] = useState(today());
  const [lines, setLines] = useState<Line[]>([
    emptyLine("debit"),
    emptyLine("credit"),
  ]);
  const [newAccrual, setNewAccrual] = useState({
    name: "",
    debitAccountId: "",
    creditAccountId: "",
    amount: "",
    frequency: "monthly",
    startDate: today(),
  });

  const refresh = useCallback(async () => {
    try {
      const [l, a, e, c, m, p, group] = await Promise.all([
        api.get<{ data: Ledger[] }>("/finance/advanced/ledgers"),
        api.get<{ data: Account[] }>("/finance/advanced/accounts"),
        api.get<{ data: Entry[] }>("/finance/advanced/entries"),
        api.get<{ data: Accrual[] }>("/finance/advanced/accruals"),
        api.get<{ data: CloseMonitor }>("/finance/advanced/close-monitor"),
        api.get<{ data: Permissions }>("/finance/ledger/my-permissions"),
        api.get<{ data: Consolidation[] }>("/finance/advanced/consolidations"),
      ]);
      setLedgers(l.data);
      setAccounts(a.data);
      setEntries(e.data);
      setAccruals(c.data);
      setMonitor(m.data);
      setPermissions(p.data);
      setConsolidations(group.data);
      setLedgerId((current) => current || String(l.data[0]?.id ?? ""));
      setError("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not load accounting data",
      );
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!ledgerId) return;
    void api
      .get<{
        data: Balance[];
        totals: { debit: string; credit: string; balanced: boolean };
      }>(`/finance/advanced/trial-balance?ledgerId=${ledgerId}&asOf=${asOf}`)
      .then((result) => {
        setBalances(result.data);
        setTotals(result.totals);
      })
      .catch((e) =>
        setError(
          e instanceof Error ? e.message : "Could not load trial balance",
        ),
      );
  }, [ledgerId, asOf, entries]);
  useEffect(() => {
    if (!ledgerId) return;
    void api
      .get<{ data: JournalLine[] }>(
        `/finance/advanced/universal-journal?ledgerId=${ledgerId}&from=1900-01-01&to=${asOf}&page=${journalPage}&limit=50`,
      )
      .then((result) => setJournal(result.data))
      .catch((e) =>
        setError(
          e instanceof Error ? e.message : "Could not load universal journal",
        ),
      );
  }, [ledgerId, asOf, journalPage, entries]);
  const selected = ledgers.find((x) => String(x.id) === ledgerId);
  const income = balances
    .filter((x) => x.type === "Income")
    .reduce((sum, x) => sum + toCents(x.credit) - toCents(x.debit), 0n);
  const expenses = balances
    .filter((x) => x.type === "Expense")
    .reduce((sum, x) => sum + toCents(x.debit) - toCents(x.credit), 0n);
  const assets = balances
    .filter((x) => x.type === "Asset")
    .reduce((sum, x) => sum + toCents(x.debit) - toCents(x.credit), 0n);
  const liabilities = balances
    .filter((x) => x.type === "Liability")
    .reduce((sum, x) => sum + toCents(x.credit) - toCents(x.debit), 0n);
  const equity = balances
    .filter((x) => x.type === "Equity")
    .reduce((sum, x) => sum + toCents(x.credit) - toCents(x.debit), 0n);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Accounting action failed");
    } finally {
      setBusy(false);
    }
  }
  async function createLedger() {
    await run(async () => {
      await api.post("/finance/advanced/ledgers", {
        ...newLedger,
        isPrimary: ledgers.length === 0,
      });
      setNewLedger({
        code: "",
        name: "",
        gaap: "IFRS",
        currency: "INR",
        requiresApproval: true,
      });
    });
  }
  async function createEntry() {
    await run(async () => {
      if (!selected) throw new Error("Select a ledger");
      await api.post("/finance/advanced/entries", {
        ledgerId: selected.id,
        date: entryDate,
        memo,
        lines: lines.map((line) => ({
          accountId: Number(line.accountId),
          debit: line.side === "debit" ? line.amount : "0",
          credit: line.side === "credit" ? line.amount : "0",
          currency: selected.currency,
          transactionAmount: line.amount,
          exchangeRate: "1",
        })),
      });
      setMemo("");
      setLines([emptyLine("debit"), emptyLine("credit")]);
    });
  }
  async function createAccrual() {
    await run(async () => {
      if (!selected) throw new Error("Select a ledger");
      await api.post("/finance/advanced/accruals", {
        ...newAccrual,
        ledgerId: selected.id,
        debitAccountId: Number(newAccrual.debitAccountId),
        creditAccountId: Number(newAccrual.creditAccountId),
      });
      setNewAccrual({
        name: "",
        debitAccountId: "",
        creditAccountId: "",
        amount: "",
        frequency: "monthly",
        startDate: today(),
      });
    });
  }
  const accountOptions = (
    <>
      <option value="">Select account</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.code} · {a.name}
        </option>
      ))}
    </>
  );

  return (
    <div className="space-y-5 text-white">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300"
        >
          {error}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
          <div className="text-xs text-white/40">Ledgers</div>
          <div className="mt-1 text-2xl font-semibold">{ledgers.length}</div>
          <div className="mt-2 text-xs text-white/50">
            Primary and parallel GAAP books
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
          <div className="text-xs text-white/40">Journal drafts</div>
          <div className="mt-1 text-2xl font-semibold">
            {monitor?.legacyDrafts ?? "—"}
          </div>
          <div className="mt-2 text-xs text-white/50">
            Legacy GL drafts awaiting posting
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
          <div className="text-xs text-white/40">Advanced entries pending</div>
          <div className="mt-1 text-2xl font-semibold">
            {monitor?.advancedPending.reduce((sum, x) => sum + x.count, 0) ??
              "—"}
          </div>
          <div className="mt-2 text-xs text-white/50">
            Review before period close
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">
              Parallel ledgers and trial balance
            </h2>
            <p className="text-xs text-white/40">
              Every ledger includes existing posted GL entries, plus its own
              GAAP adjustments.
            </p>
          </div>
          <div className="flex gap-2">
            <select
              aria-label="Ledger"
              className={field}
              value={ledgerId}
              onChange={(e) => setLedgerId(e.target.value)}
            >
              {ledgers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.code} · {x.gaap}
                </option>
              ))}
            </select>
            <Input
              aria-label="As of date"
              type="date"
              className="w-40 border-white/10 bg-[#10182b] text-white"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-white/10 text-left text-xs text-white/40">
              <tr>
                <th className="py-2">Account</th>
                <th>Type</th>
                <th className="text-right">Debit</th>
                <th className="text-right">Credit</th>
                <th className="text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {balances.map((x) => (
                <tr className="border-b border-white/5" key={x.account_id}>
                  <td className="py-2">
                    {x.code} · {x.name}
                  </td>
                  <td>{x.type}</td>
                  <td className="text-right">{money(x.debit)}</td>
                  <td className="text-right">{money(x.credit)}</td>
                  <td className="text-right">{money(x.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={2} className="pt-3">
                  Total{" "}
                  {totals && !totals.balanced && (
                    <span className="text-red-300">· out of balance</span>
                  )}
                </td>
                <td className="pt-3 text-right">{money(totals?.debit ?? 0)}</td>
                <td className="pt-3 text-right">
                  {money(totals?.credit ?? 0)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {selected && (
        <div className="grid gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
            <div className="text-xs text-white/40">Income</div>
            <div className="mt-1 font-semibold">
              {selected.currency} {moneyCents(income)}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
            <div className="text-xs text-white/40">Expenses</div>
            <div className="mt-1 font-semibold">
              {selected.currency} {moneyCents(expenses)}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
            <div className="text-xs text-white/40">Net income</div>
            <div className="mt-1 font-semibold">
              {selected.currency} {moneyCents(income - expenses)}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-4">
            <div className="text-xs text-white/40">Balance sheet check</div>
            <div className="mt-1 font-semibold">
              {moneyCents(assets - liabilities - equity - income + expenses)}
            </div>
            <div className="text-xs text-white/40">
              Assets − liabilities − equity − net income
            </div>
          </div>
        </div>
      )}
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">Universal journal</h2>
            <p className="text-xs text-white/40">
              Posted GL and ledger adjustments through {asOf}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={journalPage === 1}
              onClick={() => setJournalPage(journalPage - 1)}
            >
              Previous
            </Button>
            <span className="self-center text-xs text-white/50">
              Page {journalPage}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={journal.length < 50}
              onClick={() => setJournalPage(journalPage + 1)}
            >
              Next
            </Button>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-white/10 text-left text-xs text-white/40">
              <tr>
                <th className="py-2">Date</th>
                <th>Source</th>
                <th>Reference</th>
                <th>Account</th>
                <th>Memo</th>
                <th className="text-right">Debit</th>
                <th className="text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {journal.map((x, i) => (
                <tr
                  key={`${x.source}-${x.entry_id}-${i}`}
                  className="border-b border-white/5"
                >
                  <td className="py-2">{String(x.entry_date).slice(0, 10)}</td>
                  <td>{x.source}</td>
                  <td>{x.reference || x.entry_id}</td>
                  <td>
                    {x.account_code} · {x.account_name}
                  </td>
                  <td>{x.memo}</td>
                  <td className="text-right">{money(x.debit)}</td>
                  <td className="text-right">{money(x.credit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {permissions.canCreate && (
        <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
          <h2 className="font-semibold">Add ledger</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Input
              aria-label="Ledger code"
              placeholder="Code"
              value={newLedger.code}
              onChange={(e) =>
                setNewLedger({ ...newLedger, code: e.target.value })
              }
              className="w-28 border-white/10 bg-[#10182b] text-white"
            />
            <Input
              aria-label="Ledger name"
              placeholder="Name"
              value={newLedger.name}
              onChange={(e) =>
                setNewLedger({ ...newLedger, name: e.target.value })
              }
              className="w-48 border-white/10 bg-[#10182b] text-white"
            />
            <Input
              aria-label="Accounting standard"
              placeholder="GAAP / standard"
              value={newLedger.gaap}
              onChange={(e) =>
                setNewLedger({ ...newLedger, gaap: e.target.value })
              }
              className="w-36 border-white/10 bg-[#10182b] text-white"
            />
            <Input
              aria-label="Currency"
              placeholder="Currency"
              maxLength={3}
              value={newLedger.currency}
              onChange={(e) =>
                setNewLedger({
                  ...newLedger,
                  currency: e.target.value.toUpperCase(),
                })
              }
              className="w-24 border-white/10 bg-[#10182b] text-white"
            />
            <label className="flex items-center gap-2 text-xs text-white/60">
              <input
                type="checkbox"
                checked={newLedger.requiresApproval}
                onChange={(e) =>
                  setNewLedger({
                    ...newLedger,
                    requiresApproval: e.target.checked,
                  })
                }
              />{" "}
              Require approval
            </label>
            <Button
              disabled={busy || !newLedger.code || !newLedger.name}
              onClick={() => void createLedger()}
            >
              Create ledger
            </Button>
          </div>
        </div>
      )}
      {selected && permissions.canCreate && (
        <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
          <h2 className="font-semibold">New journal adjustment</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Input
              type="date"
              aria-label="Entry date"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="w-40 border-white/10 bg-[#10182b] text-white"
            />
            <Input
              aria-label="Memo"
              placeholder="Memo"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="max-w-xl flex-1 border-white/10 bg-[#10182b] text-white"
            />
          </div>
          <div className="mt-3 space-y-2">
            {lines.map((line, index) => (
              <div key={index} className="flex flex-wrap gap-2">
                <select
                  aria-label={`Line ${index + 1} account`}
                  className={`${field} min-w-64 flex-1`}
                  value={line.accountId}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, i) =>
                        i === index ? { ...x, accountId: e.target.value } : x,
                      ),
                    )
                  }
                >
                  {accountOptions}
                </select>
                <select
                  aria-label={`Line ${index + 1} side`}
                  className={field}
                  value={line.side}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, i) =>
                        i === index
                          ? { ...x, side: e.target.value as Line["side"] }
                          : x,
                      ),
                    )
                  }
                >
                  <option value="debit">Debit</option>
                  <option value="credit">Credit</option>
                </select>
                <Input
                  aria-label={`Line ${index + 1} amount`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder={selected.currency}
                  value={line.amount}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, i) =>
                        i === index ? { ...x, amount: e.target.value } : x,
                      ),
                    )
                  }
                  className="w-40 border-white/10 bg-[#10182b] text-white"
                />
                {lines.length > 2 && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setLines(lines.filter((_, i) => i !== index))
                    }
                  >
                    Remove
                  </Button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              variant="outline"
              onClick={() => setLines([...lines, emptyLine("debit")])}
            >
              Add line
            </Button>
            <Button
              disabled={
                busy || !memo || lines.some((x) => !x.accountId || !x.amount)
              }
              onClick={() => void createEntry()}
            >
              Save draft
            </Button>
          </div>
        </div>
      )}
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <h2 className="font-semibold">Advanced journal workflow</h2>
        <div className="mt-3 space-y-2">
          {entries.length === 0 && (
            <p className="text-sm text-white/40">No advanced entries yet.</p>
          )}
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 py-2 text-sm"
            >
              <div>
                #{entry.id} · {String(entry.entry_date).slice(0, 10)} ·{" "}
                {entry.memo}{" "}
                <span className="text-white/40">
                  ({entry.ledger_code}, {entry.status})
                </span>
              </div>
              <div className="flex gap-2">
                {permissions.canEdit &&
                  entry.status === "draft" &&
                  entry.created_by !== user?.id && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          api.post(
                            `/finance/advanced/entries/${entry.id}/approve`,
                            {},
                          ),
                        )
                      }
                    >
                      Approve
                    </Button>
                  )}
                {permissions.canEdit &&
                  entry.status !== "posted" &&
                  (entry.status === "approved" ||
                    !ledgers.find((l) => l.code === entry.ledger_code)
                      ?.requires_approval) && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          api.post(
                            `/finance/advanced/entries/${entry.id}/post`,
                            {},
                          ),
                        )
                      }
                    >
                      Post
                    </Button>
                  )}
                {permissions.canEdit && entry.status === "posted" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        api.post(
                          `/finance/advanced/entries/${entry.id}/reverse`,
                          { date: today(), memo: `Reversal of ${entry.memo}` },
                        ),
                      )
                    }
                  >
                    Reverse
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <h2 className="font-semibold">Automated accruals</h2>
        <p className="mt-1 text-xs text-white/40">
          Run due rules to create reviewable journal drafts.
        </p>
        {selected && permissions.canCreate && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Input
              aria-label="Accrual name"
              placeholder="Rule name"
              value={newAccrual.name}
              onChange={(e) =>
                setNewAccrual({ ...newAccrual, name: e.target.value })
              }
              className="w-44 border-white/10 bg-[#10182b] text-white"
            />
            <select
              aria-label="Accrual debit account"
              className={field}
              value={newAccrual.debitAccountId}
              onChange={(e) =>
                setNewAccrual({ ...newAccrual, debitAccountId: e.target.value })
              }
            >
              {accountOptions}
            </select>
            <select
              aria-label="Accrual credit account"
              className={field}
              value={newAccrual.creditAccountId}
              onChange={(e) =>
                setNewAccrual({
                  ...newAccrual,
                  creditAccountId: e.target.value,
                })
              }
            >
              {accountOptions}
            </select>
            <Input
              aria-label="Accrual amount"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="Amount"
              value={newAccrual.amount}
              onChange={(e) =>
                setNewAccrual({ ...newAccrual, amount: e.target.value })
              }
              className="w-32 border-white/10 bg-[#10182b] text-white"
            />
            <select
              aria-label="Frequency"
              className={field}
              value={newAccrual.frequency}
              onChange={(e) =>
                setNewAccrual({ ...newAccrual, frequency: e.target.value })
              }
            >
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
            </select>
            <Input
              aria-label="Start date"
              type="date"
              value={newAccrual.startDate}
              onChange={(e) =>
                setNewAccrual({ ...newAccrual, startDate: e.target.value })
              }
              className="w-40 border-white/10 bg-[#10182b] text-white"
            />
            <Button
              disabled={busy || !newAccrual.name || !newAccrual.amount}
              onClick={() => void createAccrual()}
            >
              Add rule
            </Button>
          </div>
        )}
        <div className="mt-3 space-y-1 text-sm text-white/60">
          {accruals.map((x) => (
            <div key={x.id}>
              {x.name} · {money(x.amount)} · {x.frequency} · next{" "}
              {String(x.next_date).slice(0, 10)}
            </div>
          ))}
        </div>
        {permissions.canEdit && (
          <Button
            className="mt-3"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(() =>
                api.post("/finance/advanced/accruals/run", { asOf }),
              )
            }
          >
            Run due accruals through {asOf}
          </Button>
        )}
      </div>
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <h2 className="font-semibold">Consolidation</h2>
        <p className="mt-1 text-xs text-white/40">
          Capture a balanced group trial balance after intercompany elimination.
          All companies must share a functional currency and ledger code.
        </p>
        {selected && permissions.canEdit && (
          <Button
            className="mt-3"
            disabled={busy}
            onClick={() =>
              void run(() =>
                api.post("/finance/advanced/consolidations", {
                  ledgerCode: selected.code,
                  asOf,
                }),
              )
            }
          >
            Consolidate through {asOf}
          </Button>
        )}
        <div className="mt-3 space-y-1 text-sm text-white/60">
          {consolidations.map((x) => (
            <div key={x.id}>
              #{x.id} · {x.ledger_code} · {String(x.as_of_date).slice(0, 10)} ·{" "}
              {x.entity_count} companies · {x.currency} {money(x.total_debit)}{" "}
              debit / {money(x.total_credit)} credit
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-xl border border-white/10 bg-[#0a0f1e] p-5">
        <h2 className="font-semibold">Continuous close</h2>
        <p className="mt-2 text-sm text-white/60">
          Unresolved intercompany: {monitor?.unresolvedIntercompany ?? "—"} ·
          Draft revaluations: {monitor?.draftRevaluations ?? "—"} · Due accrual
          rules: {monitor?.dueAccruals ?? "—"}
        </p>
        {selected && permissions.canCreate && (
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              aria-label="Year-end period"
              className={field}
              value={yearEndPeriodId}
              onChange={(e) => setYearEndPeriodId(e.target.value)}
            >
              <option value="">Select year-end period</option>
              {monitor?.periods
                .filter((p) => p.is_year_end && p.status === "open")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="Retained earnings account"
              className={field}
              value={retainedAccountId}
              onChange={(e) => setRetainedAccountId(e.target.value)}
            >
              <option value="">Retained earnings account</option>
              {accounts
                .filter((a) => a.type === "Equity")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
            </select>
            <Button
              disabled={busy || !yearEndPeriodId || !retainedAccountId}
              onClick={() =>
                void run(() =>
                  api.post("/finance/advanced/year-end", {
                    ledgerId: selected.id,
                    periodId: Number(yearEndPeriodId),
                    retainedEarningsAccountId: Number(retainedAccountId),
                  }),
                )
              }
            >
              Prepare year-end entry
            </Button>
          </div>
        )}
        <div className="mt-2 text-sm text-white/60">
          {monitor?.periods.map((p) => (
            <div key={p.id}>
              {p.name} · {p.status} · ends {p.end_date}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-white/40">
          Review drafts, approvals, trial balance, intercompany entries, and
          currency revaluation before closing a period.
        </p>
      </div>
    </div>
  );
}
