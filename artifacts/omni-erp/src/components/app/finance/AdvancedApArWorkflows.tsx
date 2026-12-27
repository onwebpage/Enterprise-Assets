import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

type Mode = "ap" | "ar";
type Risk = { id: number; name: string; score: number; band: string; exposure: string; overdue: string; overLimit: boolean; basis: { overduePct: number; overdueCount: number } };
type Proposal = { id: number; status: string; payment_date: string; total_amount: string; lines: { billId: number; amount: string }[] };
type DueBill = { id: number; bill_number: string; due_date: string; vendor_name: string; outstanding: string };
type Collection = { id: number; invoice_number: string; customer_name: string; outstanding: string; expected_date: string; avg_delay_days: number };
type Dunning = { id: number; invoice_number: string; customer_name: string; level: number; as_of_date: string; amount_due: string; status: string };
type Suggestion = { id: number; invoice_number: string; outstanding: string; suggestedAmount: string; reference_score: number };
type Intake = { billNumber: string | null; issueDate: string | null; dueDate: string | null; subtotal: string | null; taxAmount: string; totalAmount: string | null; vendorName: string; issues: string[]; valid: boolean };
const base = "/finance/ap-ar";
const input = "rounded-md border border-white/10 bg-[#10182b] px-3 py-2 text-sm text-white outline-none focus:border-blue-500";
const button = "rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-40 hover:bg-blue-500";
const card = "rounded-xl border border-white/[0.07] bg-[#0a0f1e] p-5";
const today = () => new Date().toISOString().slice(0, 10);

export default function AdvancedApArWorkflows({ mode, canCreate, canEdit }: { mode: Mode; canCreate: boolean; canEdit: boolean }) {
  const [risk, setRisk] = useState<Risk[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [dueBills, setDueBills] = useState<DueBill[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [dunning, setDunning] = useState<Dunning[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [unallocated, setUnallocated] = useState("");
  const [paymentDate, setPaymentDate] = useState(today());
  const [billIds, setBillIds] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [invoiceText, setInvoiceText] = useState("");
  const [intake, setIntake] = useState<Intake | null>(null);
  const [matchId, setMatchId] = useState("");
  const [matchResult, setMatchResult] = useState<{ matched: boolean; issues: string[]; lines: { invoice_line_id: number; issues: string[] }[] } | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const riskResult = await api.get<{ data: Risk[] }>(`${base}/risk/${mode === "ap" ? "vendors" : "customers"}`);
      setRisk(riskResult.data);
      if (mode === "ap") setProposals((await api.get<{ data: Proposal[] }>(`${base}/payment-proposals`)).data);
      else {
        setCollections((await api.get<{ data: Collection[] }>(`${base}/collections`)).data);
        setDunning((await api.get<{ data: Dunning[] }>(`${base}/dunning`)).data);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load workflows"); }
  }, [mode]);
  useEffect(() => { void refresh(); }, [refresh]);
  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setMessage("");
    try { await work(); setMessage(success); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Operation failed"); }
    finally { setBusy(false); }
  };
  const createProposal = () => {
    const ids = billIds.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!ids.length || ids.some(id => !Number.isInteger(id) || id <= 0)) { setMessage("Enter valid bill IDs separated by commas"); return; }
    void run(() => api.post(`${base}/payment-proposals`, { paymentDate, billIds: ids }), "Payment proposal created");
  };
  const suggestBills = () => void run(async () => {
    const rows = (await api.get<{ data: DueBill[] }>(`${base}/payment-proposals/suggestions?asOf=${paymentDate}`)).data;
    setDueBills(rows);
    setBillIds(rows.map(row => row.id).join(","));
  }, "Due bills selected for proposal review");
  const previewIntake = () => void run(async () => {
    const result = await api.post<{ data: Intake }>(`${base}/invoice-intake/preview`, { vendorId: Number(vendorId), text: invoiceText });
    setIntake(result.data);
  }, "Digital invoice fields extracted for review");
  const createDraft = () => void run(async () => {
    await api.post(`${base}/invoice-intake/create-draft`, { vendorId: Number(vendorId), text: invoiceText });
    setIntake(null); setInvoiceText("");
  }, "Draft bill created; review line items in Bills before issue");
  const getMatch = () => void run(async () => {
    const result = await api.get<{ data: typeof matchResult }>(`${base}/three-way-match/${Number(matchId)}`);
    setMatchResult(result.data);
  }, "Three-way match checked");
  const suggest = () => void run(async () => {
    const query = new URLSearchParams({ customerId, reference, amount });
    const result = await api.get<{ data: Suggestion[]; unallocated: string }>(`${base}/allocation-suggestions?${query}`);
    setSuggestions(result.data); setUnallocated(result.unallocated);
  }, "Allocation suggestions refreshed");
  const allocate = () => void run(async () => {
    await api.post(`${base}/allocate`, { customerId: Number(customerId), paymentDate, method: "bank_transfer", reference,
      allocations: suggestions.filter(row => Number(row.suggestedAmount) > 0).map(row => ({ invoiceId: row.id, amount: row.suggestedAmount })) });
    setSuggestions([]); setUnallocated("");
  }, "Payments allocated to invoices");

  return <div className="space-y-5">
    {message && <div role="status" className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-sm text-blue-100">{message}</div>}
    <section className={card}>
      <h2 className="mb-1 text-base font-semibold text-white">{mode === "ap" ? "Vendor" : "Customer"} risk assessment</h2>
      <p className="mb-4 text-xs text-white/40">Score uses current overdue exposure, overdue document count, account status, and customer credit limit.</p>
      <div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm text-white/70"><thead className="text-xs text-white/40"><tr><th className="p-2">Name</th><th className="p-2">Score</th><th className="p-2">Risk</th><th className="p-2">Exposure</th><th className="p-2">Overdue</th></tr></thead><tbody>{risk.map(row => <tr key={row.id} className="border-t border-white/[0.06]"><td className="p-2">{row.name}</td><td className="p-2">{row.score}</td><td className="p-2">{row.band}{row.overLimit ? " · over limit" : ""}</td><td className="p-2">{row.exposure}</td><td className="p-2">{row.overdue}</td></tr>)}</tbody></table>{!risk.length && <p className="p-2 text-sm text-white/40">No party records.</p>}</div>
    </section>
    {mode === "ap" ? <>
      <section className={card}>
        <h2 className="mb-1 text-base font-semibold text-white">Digital invoice intake</h2>
        <p className="mb-3 text-xs text-white/40">Paste text from an electronic invoice. Review extracted fields before creating a draft bill; line items require review in Bills.</p>
        <div className="mb-2 flex gap-2"><input aria-label="Vendor ID" className={input} type="number" min="1" placeholder="Vendor ID" value={vendorId} onChange={e => { setVendorId(e.target.value); setIntake(null); }} /><button className={button} disabled={busy || !vendorId || !invoiceText} onClick={previewIntake}>Extract fields</button></div>
        <textarea aria-label="Digital invoice text" className={`${input} min-h-32 w-full`} value={invoiceText} onChange={e => { setInvoiceText(e.target.value); setIntake(null); }} placeholder="Invoice No: ...&#10;Invoice Date: YYYY-MM-DD&#10;Due Date: YYYY-MM-DD&#10;Subtotal: ...&#10;Tax: ...&#10;Total: ..." />
        {intake && <div className="mt-3 space-y-1 text-sm text-white/70"><p>{intake.vendorName} · {intake.billNumber ?? "Number missing"} · {intake.issueDate ?? "Issue date missing"} · due {intake.dueDate ?? "date missing"}</p><p>Subtotal {intake.subtotal ?? "missing"} + tax {intake.taxAmount} = total {intake.totalAmount ?? "missing"}</p>{intake.issues.map((issue, i) => <p key={i} className="text-amber-300">{issue}</p>)}{canCreate && <button className={button} disabled={busy || !intake.valid} onClick={createDraft}>Create reviewed draft bill</button>}</div>}
      </section>
      <section className={card}>
        <h2 className="mb-3 text-base font-semibold text-white">Three-way match</h2>
        <div className="flex flex-wrap gap-2"><input aria-label="Purchase invoice ID" className={input} type="number" min="1" placeholder="Purchase invoice ID" value={matchId} onChange={e => setMatchId(e.target.value)} /><button className={button} disabled={busy || !matchId} onClick={getMatch}>Check PO, receipt and invoice</button></div>
        {matchResult && <div className="mt-3 text-sm text-white/70"><p>{matchResult.matched ? "Matched" : "Exceptions found"}</p>{matchResult.issues.map((issue, i) => <p key={i} className="text-amber-300">{issue}</p>)}{matchResult.lines.map(line => <p key={line.invoice_line_id}>Line {line.invoice_line_id}: {line.issues.length ? line.issues.join("; ") : "Matched"}</p>)}</div>}
      </section>
      <section className={card}>
        <h2 className="mb-3 text-base font-semibold text-white">Payment proposals</h2>
        {canCreate && <div className="mb-4 flex flex-wrap gap-2"><input aria-label="Bill IDs" className={input} placeholder="Bill IDs, comma separated" value={billIds} onChange={e => setBillIds(e.target.value)} /><input aria-label="Payment date" className={input} type="date" value={paymentDate} onChange={e => setPaymentDate(e.target.value)} /><button className={button} disabled={busy} onClick={suggestBills}>Suggest due bills</button><button className={button} disabled={busy || !billIds.trim()} onClick={createProposal}>Create proposal</button></div>}
        {dueBills.length > 0 && <div className="mb-4 max-h-40 overflow-auto text-sm text-white/60">{dueBills.map(row => <p key={row.id}>{row.bill_number} · {row.vendor_name} · due {row.due_date} · {row.outstanding}</p>)}</div>}
        <div className="space-y-2">{proposals.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] p-3 text-sm text-white/70"><span>#{row.id} · {row.payment_date} · {row.total_amount} · {row.status} · {row.lines.length} bills</span><div className="flex gap-2">{canEdit && row.status === "draft" && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/payment-proposals/${row.id}/approve`, {}), "Proposal approved")}>Approve</button>}{canEdit && row.status === "approved" && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/payment-proposals/${row.id}/execute`, {}), "Payments recorded; complete banking settlement separately")}>Record payments</button>}{canEdit && ["draft", "approved"].includes(row.status) && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/payment-proposals/${row.id}/reject`, {}), "Proposal rejected")}>Reject</button>}</div></div>)}</div>
      </section>
    </> : <>
      <section className={card}><h2 className="mb-1 text-base font-semibold text-white">Collection forecast</h2><p className="mb-3 text-xs text-white/40">Expected dates use actual customer payment delays. No history uses the due date.</p><div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm text-white/70"><thead className="text-xs text-white/40"><tr><th className="p-2">Invoice</th><th className="p-2">Customer</th><th className="p-2">Outstanding</th><th className="p-2">Expected</th><th className="p-2">Avg. delay</th></tr></thead><tbody>{collections.map(row => <tr key={row.id} className="border-t border-white/[0.06]"><td className="p-2">{row.invoice_number}</td><td className="p-2">{row.customer_name}</td><td className="p-2">{row.outstanding}</td><td className="p-2">{row.expected_date}</td><td className="p-2">{row.avg_delay_days} days</td></tr>)}</tbody></table></div></section>
      <section className={card}><div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold text-white">Dunning notices</h2>{canEdit && <button className={button} disabled={busy} onClick={() => void run(() => api.post(`${base}/dunning/run`, { asOf: today() }), "Overdue notices prepared")}>Prepare overdue notices</button>}</div><p className="mb-3 text-xs text-white/40">Prepared notices are internal records for review.</p>{dunning.map(row => <p key={row.id} className="border-t border-white/[0.06] py-2 text-sm text-white/70">{row.invoice_number} · {row.customer_name} · level {row.level} · {row.amount_due} · {row.status}</p>)}</section>
      <section className={card}><h2 className="mb-3 text-base font-semibold text-white">Payment allocation</h2><div className="mb-3 flex flex-wrap gap-2"><input aria-label="Customer ID" className={input} type="number" min="1" placeholder="Customer ID" value={customerId} onChange={e => setCustomerId(e.target.value)} /><input aria-label="Payment reference" className={input} placeholder="Bank reference or invoice number" value={reference} onChange={e => setReference(e.target.value)} /><input aria-label="Amount" className={input} inputMode="decimal" placeholder="Amount" value={amount} onChange={e => setAmount(e.target.value)} /><input aria-label="Payment date" className={input} type="date" value={paymentDate} onChange={e => setPaymentDate(e.target.value)} /><button className={button} disabled={busy || !customerId || !reference || !amount} onClick={suggest}>Suggest</button></div>{suggestions.map(row => <p key={row.id} className="border-t border-white/[0.06] py-2 text-sm text-white/70">{row.invoice_number}: {row.suggestedAmount} of {row.outstanding} · reference score {row.reference_score}</p>)}{suggestions.length > 0 && <div className="mt-2 flex items-center gap-3 text-sm text-white/60"><span>Unallocated: {unallocated}</span>{canCreate && <button className={button} disabled={busy} onClick={allocate}>Record allocations</button>}</div>}</section>
    </>}
  </div>;
}
