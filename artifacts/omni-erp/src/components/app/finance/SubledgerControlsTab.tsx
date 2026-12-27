import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

type Source = "ar_invoice" | "ar_payment" | "ap_bill" | "ap_payment";
type Ledger = { id: number; code: string; name: string };
type Account = { id: number; code: string; name: string };
type Rule = { id: number; source_type: Source; ledger_id: number; control_account_id: number; offset_account_id: number; tax_account_id: number | null; active: boolean };
type Queue = { id: number; source_type: Source; reference: string | null; amount: string; entry_id: number | null; journal_status: string | null };
type Recon = { kind: Source; source_count: number; source_total: string; linked_count: number; posted_count: number; unlinked_total: string; pending_total: string; changed_total: string; journal_debit_total: string; journal_credit_total: string; posting_variance: string };
type Permission = { canView: boolean; canEdit: boolean };
const base = "/finance/ap-ar";
const input = "rounded-md border border-white/10 bg-[#10182b] px-3 py-2 text-sm text-white";
const button = "rounded-md bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-40 hover:bg-blue-500";
const card = "rounded-xl border border-white/[0.07] bg-[#0a0f1e] p-5";
const kinds: Source[] = ["ar_invoice", "ar_payment", "ap_bill", "ap_payment"];

export default function SubledgerControlsTab() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [queue, setQueue] = useState<Queue[]>([]);
  const [recon, setRecon] = useState<Recon[]>([]);
  const [permission, setPermission] = useState<Permission>({ canView: false, canEdit: false });
  const [sourceType, setSourceType] = useState<Source>("ar_invoice");
  const [ledgerId, setLedgerId] = useState("");
  const [control, setControl] = useState("");
  const [offset, setOffset] = useState("");
  const [tax, setTax] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const p = await api.get<{ data: Permission }>("/finance/ledger/my-permissions");
      setPermission(p.data);
      if (!p.data.canView) return;
      const [r, l, a, q, x] = await Promise.all([
        api.get<{ data: Rule[] }>(`${base}/rules`),
        api.get<{ data: Ledger[] }>("/finance/advanced/ledgers"),
        api.get<{ data: Account[] }>("/finance/advanced/accounts"),
        api.get<{ data: Queue[] }>(`${base}/posting-queue`),
        api.get<{ data: Recon[] }>(`${base}/reconciliation`),
      ]);
      setRules(r.data); setLedgers(l.data); setAccounts(a.data); setQueue(q.data); setRecon(x.data);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Unable to load subledger controls"); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const rule = rules.find(x => x.source_type === sourceType); setLedgerId(String(rule?.ledger_id ?? "")); setControl(String(rule?.control_account_id ?? "")); setOffset(String(rule?.offset_account_id ?? "")); setTax(String(rule?.tax_account_id ?? "")); }, [sourceType, rules]);
  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setMessage("");
    try { await action(); setMessage(success); await refresh(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Operation failed"); }
    finally { setBusy(false); }
  };
  const save = () => void run(() => api.put(`${base}/rules`, { sourceType, ledgerId: Number(ledgerId), controlAccountId: Number(control), offsetAccountId: Number(offset), taxAccountId: tax ? Number(tax) : null, active: true }), "Posting rule saved");
  if (!permission.canView) return <p className="text-sm text-white/50">Finance view permission is required.</p>;
  return <div className="space-y-5">
    {message && <p role="status" className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-sm text-blue-100">{message}</p>}
    <section className={card}>
      <h2 className="mb-1 text-base font-semibold text-white">Subledger posting rules</h2>
      <p className="mb-4 text-xs text-white/40">Choose accounts for each source type. Tax account is required when invoices or bills contain tax. Ledger approval settings apply to new journal entries.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Source type" className={input} value={sourceType} onChange={e => setSourceType(e.target.value as Source)}>{kinds.map(x => <option key={x} value={x}>{x.replace("_", " ")}</option>)}</select>
        <select aria-label="Ledger" className={input} value={ledgerId} onChange={e => setLedgerId(e.target.value)}><option value="">Ledger</option>{ledgers.map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select>
        {([[control, setControl, "Control account"], [offset, setOffset, "Offset account"], [tax, setTax, "Tax account (optional)"]] as const).map(([value, set, label]) => <select key={label} aria-label={label} className={input} value={value} onChange={e => set(e.target.value)}><option value="">{label}</option>{accounts.map(x => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select>)}
        {permission.canEdit && <button className={button} disabled={busy || !ledgerId || !control || !offset} onClick={save}>Save rule</button>}
      </div>
    </section>
    <section className={card}>
      <h2 className="mb-3 text-base font-semibold text-white">AP/AR reconciliation</h2>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm text-white/70"><thead className="text-xs text-white/40"><tr>{["Source","Transactions","Source total","Linked","Posted","Unlinked total","Pending total","Changed total","Journal debit","Journal credit","Posting variance"].map(x => <th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>{recon.map(x => <tr key={x.kind} className="border-t border-white/[0.06]"><td className="p-2">{x.kind}</td><td className="p-2">{x.source_count}</td><td className="p-2">{x.source_total}</td><td className="p-2">{x.linked_count}</td><td className="p-2">{x.posted_count}</td><td className="p-2">{x.unlinked_total}</td><td className="p-2">{x.pending_total}</td><td className="p-2">{x.changed_total}</td><td className="p-2">{x.journal_debit_total}</td><td className="p-2">{x.journal_credit_total}</td><td className="p-2">{x.posting_variance}</td></tr>)}</tbody></table></div>
    </section>
    <section className={card}>
      <h2 className="mb-3 text-base font-semibold text-white">Posting queue</h2>
      <p className="mb-3 text-xs text-white/40">Linked entries awaiting approval appear in Advanced Accounting. Existing transactions stay unchanged until reviewed.</p>
      <div className="max-h-96 overflow-auto">{queue.map(x => <div key={`${x.source_type}-${x.id}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] py-2 text-sm text-white/70"><span>{x.source_type} #{x.id} · {x.reference ?? "No reference"} · {x.amount} · {x.journal_status ?? "unlinked"}</span>{permission.canEdit && !x.entry_id && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/post/${x.source_type}/${x.id}`, {}), "Journal entry created")}>Create journal</button>}{permission.canEdit && x.journal_status === "draft" && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/post/${x.source_type}/${x.id}/cancel`, {}), "Draft posting cancelled")}>Cancel draft</button>}</div>)}</div>
    </section>
  </div>;
}
