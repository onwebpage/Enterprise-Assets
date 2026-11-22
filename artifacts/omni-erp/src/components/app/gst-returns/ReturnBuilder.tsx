import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileJson, RefreshCw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

type ValidationItem = { severity: "error" | "warning"; code: string; message: string; record?: string };
type ExportResult = {
  id?: number; returnType: "gstr1" | "gstr3b"; period: string; schemaVersion: string; schemaStatus: "Final" | "Draft";
  payload?: Record<string, unknown>; summary: Record<string, unknown>;
  validation: ValidationItem[]; generatedAt?: string;
};
type ApiResult<T> = { success: boolean; data: T; error?: string };
type HistoryItem = Pick<ExportResult, "id" | "returnType" | "period" | "schemaVersion" | "schemaStatus" | "summary" | "generatedAt"> & { gstin: string; createdAt: string };
type PortalReadiness = { gstin: string | null; adapterAvailable: boolean; connectionStatus: string; message: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const thisDate = new Date();
const currentFyStart = thisDate.getMonth() >= 3 ? thisDate.getFullYear() : thisDate.getFullYear() - 1;
const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

function periodFrom(fy: number, monthIndex: number) {
  const calendarYear = monthIndex >= 3 ? fy : fy + 1;
  return `${calendarYear}-${String(monthIndex + 1).padStart(2, "0")}`;
}

export default function ReturnBuilder() {
  const [financialYear, setFinancialYear] = useState(currentFyStart);
  const [monthIndex, setMonthIndex] = useState(thisDate.getMonth());
  const [returnType, setReturnType] = useState<"gstr1" | "gstr3b">("gstr1");
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const queryClient = useQueryClient();
  const period = useMemo(() => periodFrom(financialYear, monthIndex), [financialYear, monthIndex]);
  const historyQuery = useQuery<ApiResult<HistoryItem[]>>({
    queryKey: ["gst", "export-history", returnType, period],
    queryFn: () => api.get(`/gst/exports/history?returnType=${returnType}&period=${period}`),
    staleTime: 20_000,
  });
  const portalQuery = useQuery<ApiResult<PortalReadiness>>({
    queryKey: ["gst", "portal-integration"],
    queryFn: () => api.get("/gst/portal-integration"),
  });
  async function generate() {
    setError(null);
    setResult(null);
    setIsGenerating(true);
    try {
      const response = await api.post<ApiResult<ExportResult>>("/gst/exports/generate", { returnType, period });
      setResult(response.data);
      if (response.success) await queryClient.invalidateQueries({ queryKey: ["gst", "export-history"] });
      else setError(response.error ?? "Resolve the validation errors before downloading this return.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to generate the GST return.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function download(id: number) {
    try {
      const response = await api.get<Record<string, unknown>>(`/gst/exports/${id}/download`);
      const blob = new Blob([JSON.stringify(response, null, 2)], { type: "application/json" });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `${returnType.toUpperCase()}-${period}.json`;
      anchor.click();
      URL.revokeObjectURL(href);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to download this GST return.");
    }
  }

  const history = historyQuery.data?.data ?? [];
  const validation = result?.validation ?? [];
  const errors = validation.filter((item) => item.severity === "error");

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-white/[0.08] bg-[#0a0f1e] p-5">
        <div className="flex items-start gap-3 mb-5">
          <div className="rounded-lg bg-blue-500/10 p-2 text-blue-300"><FileJson className="h-5 w-5" /></div>
          <div>
            <h2 className="text-base font-semibold text-white">Prepare GST Return JSON</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-white/45">Builds a downloadable GSTN Taxpayer API save payload from organization-scoped source records. Generation never submits or files a return.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
          <label className="text-xs text-white/45">Return type
            <select value={returnType} onChange={(event) => { setReturnType(event.target.value as "gstr1" | "gstr3b"); setResult(null); }} className="mt-1.5 h-9 w-full rounded-md border border-white/10 bg-[#111827] px-3 text-sm text-white">
              <option value="gstr1">GSTR-1 · Outward supplies</option>
              <option value="gstr3b">GSTR-3B · Monthly summary</option>
            </select>
          </label>
          <label className="text-xs text-white/45">Financial year
            <select value={financialYear} onChange={(event) => { setFinancialYear(Number(event.target.value)); setResult(null); }} className="mt-1.5 h-9 w-full rounded-md border border-white/10 bg-[#111827] px-3 text-sm text-white">
              {Array.from({ length: 7 }, (_, index) => currentFyStart - 5 + index).map((year) => <option key={year} value={year}>{year}–{String(year + 1).slice(-2)}</option>)}
            </select>
          </label>
          <label className="text-xs text-white/45">Return month
            <select value={monthIndex} onChange={(event) => { setMonthIndex(Number(event.target.value)); setResult(null); }} className="mt-1.5 h-9 w-full rounded-md border border-white/10 bg-[#111827] px-3 text-sm text-white">
              {MONTHS.map((month, index) => <option key={month} value={index}>{month}</option>)}
            </select>
          </label>
          <Button disabled={isGenerating} onClick={generate} className="h-9 bg-[#2563EB] hover:bg-[#1d4ed8]">
            {isGenerating ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FileJson className="mr-2 h-4 w-4" />}Generate & Validate
          </Button>
        </div>
      </section>

      {error && <div role="alert" className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-3 text-sm text-amber-200">{error}</div>}

      {result && <section className="rounded-xl border border-white/[0.08] bg-[#0a0f1e] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {errors.length ? <AlertTriangle className="h-4 w-4 text-amber-300" /> : <CheckCircle2 className="h-4 w-4 text-emerald-300" />}
            <div><h3 className="text-sm font-semibold text-white">{errors.length ? `${errors.length} issue${errors.length === 1 ? "" : "s"} need attention` : "Validation passed"}</h3>
              <p className="text-xs text-white/40">GSTIN {portalQuery.data?.data.gstin ?? "not configured"} · GSTN Save API schema {result.schemaVersion} · {result.schemaStatus} · period {result.period}</p><p className="mt-0.5 text-[11px] font-medium text-blue-200/70">JSON generated · not uploaded · not filed</p></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled title={portalQuery.data?.data.message ?? "No authorized GST provider adapter is configured."} className="cursor-not-allowed bg-white/10 text-white/35 hover:bg-white/10"><Upload className="mr-2 h-3.5 w-3.5" />Upload unavailable</Button>
            {result.id && <Button size="sm" onClick={() => download(result.id!)} className="bg-emerald-600 hover:bg-emerald-500"><Download className="mr-2 h-3.5 w-3.5" />Download JSON</Button>}
          </div>
        </div>
        <p className="rounded-md border border-amber-500/20 bg-amber-500/[0.04] p-3 text-xs leading-5 text-amber-100/75">{portalQuery.data?.data.message ?? "Checking organization portal integration…"}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(result.summary).filter(([key]) => !["sourceScope", "itc"].includes(key)).map(([key, value]) => <div key={key} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <div className="text-[11px] capitalize text-white/40">{key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</div>
            <div className="mt-1 text-sm font-semibold text-white">{typeof value === "number" && /taxable|cgst|sgst|igst|cess|zeroRated|reverseCharge/i.test(key) ? money(value) : String(value)}</div>
          </div>)}
        </div>
        {result.summary.itc !== undefined && <p className="text-xs text-amber-200/80">ITC: {JSON.stringify(result.summary.itc)}. Source purchase tax records must include a GST component breakdown before ITC can be exported.</p>}
        {validation.length > 0 && <div className="space-y-2">
          {validation.map((item, index) => <div key={`${item.code}-${index}`} className={`rounded-md border p-3 text-xs ${item.severity === "error" ? "border-red-500/20 bg-red-500/[0.05] text-red-200" : "border-amber-500/20 bg-amber-500/[0.04] text-amber-100"}`}>
            <span className="font-semibold uppercase tracking-wide">{item.severity}</span>{item.record && <span className="ml-2 font-mono">{item.record}</span>}<p className="mt-1">{item.message}</p>
          </div>)}
        </div>}
        {result.payload && <details className="rounded-lg border border-white/[0.07]">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-white/55">Preview generated JSON</summary>
          <pre className="max-h-80 overflow-auto border-t border-white/[0.06] p-3 text-[11px] leading-5 text-white/65">{JSON.stringify(result.payload, null, 2)}</pre>
        </details>}
      </section>}

      <section className="rounded-xl border border-white/[0.08] bg-[#0a0f1e]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <div><h3 className="text-sm font-semibold text-white">Generation history</h3><p className="mt-1 text-xs text-white/35">Saved validated exports for {period}</p></div>
          <Button variant="outline" size="sm" onClick={() => historyQuery.refetch()} disabled={historyQuery.isFetching} className="border-white/10 bg-transparent text-white/60"><RefreshCw className={`mr-2 h-3.5 w-3.5 ${historyQuery.isFetching ? "animate-spin" : ""}`} />Refresh</Button>
        </div>
        {history.length === 0 ? <p className="px-5 py-8 text-center text-xs text-white/35">No generated exports for this return type and period.</p> : <div className="divide-y divide-white/[0.05]">
          {history.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div><div className="text-sm font-medium text-white/80">{item.returnType.toUpperCase()} · {item.period}</div><div className="mt-0.5 text-[11px] text-white/35">GSTIN {item.gstin} · API {item.schemaVersion} ({item.schemaStatus}) · {new Date(item.createdAt).toLocaleString()}</div></div>
            <Button variant="outline" size="sm" onClick={() => download(item.id!)} className="border-white/10 bg-transparent text-white/60"><Download className="mr-2 h-3.5 w-3.5" />JSON</Button>
          </div>)}
        </div>}
      </section>
    </div>
  );
}
