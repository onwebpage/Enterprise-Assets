import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, LockKeyhole, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

type PortalConfig = {
  gstin: string | null;
  configured: boolean;
  providerName: string | null;
  credentialGstinMatchesOrganization: boolean;
  hasCredentials: boolean;
  configuredAt: string | null;
  connectionStatus: "not_connected";
  adapterAvailable: false;
  message: string;
};
type PortalOperation = {
  id: number;
  generationId: number;
  returnType: string;
  period: string;
  gstin: string;
  status: string;
  providerReferenceId: string | null;
  providerMessage: string | null;
  createdAt: string;
};
type ApiResponse<T> = { success: boolean; data: T; error?: string };

export default function PortalIntegrationPanel() {
  const queryClient = useQueryClient();
  const configQuery = useQuery<ApiResponse<PortalConfig>>({
    queryKey: ["gst", "portal-integration"],
    queryFn: () => api.get("/gst/portal-integration"),
  });
  const historyQuery = useQuery<ApiResponse<PortalOperation[]>>({
    queryKey: ["gst", "portal-operations"],
    queryFn: () => api.get("/gst/portal-operations"),
  });
  const config = configQuery.data?.data;
  const [providerName, setProviderName] = useState("");
  const [credentialsJson, setCredentialsJson] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await api.put<ApiResponse<PortalConfig>>("/gst/portal-integration", { providerName, credentialsJson });
      setProviderName("");
      setCredentialsJson("");
      setNotice("Provider credential bundle encrypted and saved. The integration remains disconnected until a verified provider adapter is deployed.");
      await queryClient.invalidateQueries({ queryKey: ["gst", "portal-integration"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save provider configuration.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm("Remove the encrypted GST provider credential bundle for this organization?")) return;
    setError(null);
    setNotice(null);
    try {
      await api.delete("/gst/portal-integration");
      setNotice("Stored provider credentials removed.");
      await queryClient.invalidateQueries({ queryKey: ["gst", "portal-integration"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove provider configuration.");
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-white/[0.08] bg-[#0a0f1e] p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-amber-500/10 p-2 text-amber-300"><ShieldAlert className="h-5 w-5" /></div>
          <div>
            <h2 className="text-base font-semibold text-white">GST Portal Integration</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-white/45">GST production APIs are available through an authorized GSP/provider arrangement. This deployment has no verified provider adapter, so saving credentials will not connect the account or send returns.</p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <div className="text-[11px] text-white/40">Organization GSTIN</div>
            <div className="mt-1 font-mono text-sm text-white/80">{config?.gstin || "Not configured"}</div>
            {!config?.gstin && <p className="mt-1 text-[11px] text-amber-200/80">Add the GSTIN in Organization Settings first.</p>}
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
            <div className="text-[11px] text-white/40">Connection status</div>
            <div className="mt-1 flex items-center gap-2 text-sm text-amber-200"><AlertTriangle className="h-4 w-4" />{config?.configured ? `Not connected · ${config.providerName}` : "No provider configured"}</div>
            {config?.configured && config.credentialGstinMatchesOrganization === false && <p className="mt-1 text-[11px] text-red-200">Stored credentials are bound to a different GSTIN. Replace them before connecting.</p>}
            <p className="mt-1 text-[11px] text-white/40">{config?.hasCredentials ? "Credentials are stored encrypted; connection has not been tested." : "No provider credentials are stored."}</p>
          </div>
        </div>
        <div role="status" className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/[0.05] p-3 text-xs leading-5 text-amber-100/80">{config?.message ?? "Loading integration status…"}</div>

        <div className="mt-5 space-y-3 border-t border-white/[0.06] pt-5">
          <div>
            <h3 className="text-sm font-semibold text-white">Provider credentials</h3>
            <p className="mt-1 text-xs leading-5 text-white/40">Use only the credentials bundle issued by your contracted GSP and its documented JSON format. The bundle is encrypted at rest and never returned to the browser. Do not paste GST Portal sign-in passwords or OTPs unless your GSP explicitly requires them through an approved flow.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-white/50">Contracted GSP / provider name
              <input value={providerName} onChange={(event) => setProviderName(event.target.value)} maxLength={120} autoComplete="off" className="mt-1.5 h-9 w-full rounded-md border border-white/10 bg-[#111827] px-3 text-sm text-white outline-none focus:border-blue-500/60" placeholder="Provider name" />
            </label>
            <label className="text-xs text-white/50">Provider-issued credential bundle (JSON)
              <input type="password" value={credentialsJson} onChange={(event) => setCredentialsJson(event.target.value)} autoComplete="new-password" spellCheck={false} className="mt-1.5 h-9 w-full rounded-md border border-white/10 bg-[#111827] px-3 font-mono text-xs text-white outline-none focus:border-blue-500/60" placeholder={config?.hasCredentials ? "Enter a replacement bundle" : "Paste provider-issued JSON credentials"} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} disabled={saving || !config?.gstin || !providerName.trim() || !credentialsJson.trim()} className="bg-blue-600 hover:bg-blue-500"><LockKeyhole className="mr-2 h-4 w-4" />{saving ? "Saving securely…" : "Save credentials"}</Button>
            {config?.hasCredentials && <Button variant="outline" onClick={remove} className="border-white/10 bg-transparent text-white/70"><Trash2 className="mr-2 h-4 w-4" />Remove credentials</Button>}
            {config?.configured && <span className="inline-flex items-center gap-1 text-xs text-white/40"><CheckCircle2 className="h-3.5 w-3.5" />Stored · not connected</span>}
          </div>
          {(notice || error) && <div role={error ? "alert" : "status"} className={`rounded-md border p-3 text-xs ${error ? "border-red-500/20 bg-red-500/[0.05] text-red-200" : "border-emerald-500/20 bg-emerald-500/[0.05] text-emerald-200"}`}>{error ?? notice}</div>}
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#0a0f1e]">
        <div className="border-b border-white/[0.06] px-5 py-4"><h3 className="text-sm font-semibold text-white">Upload attempt history</h3><p className="mt-1 text-xs text-white/35">Organization-scoped audit. A local blocked attempt is never a provider upload.</p></div>
        {(historyQuery.data?.data ?? []).length === 0 ? <p className="px-5 py-8 text-center text-xs text-white/35">No upload attempts.</p> : <div className="divide-y divide-white/[0.05]">
          {historyQuery.data!.data.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div><div className="text-sm font-medium text-white/80">{item.returnType.toUpperCase()} · {item.period} · {item.status}</div><div className="mt-1 font-mono text-[11px] text-white/35">GSTIN {item.gstin} · generation #{item.generationId} · {new Date(item.createdAt).toLocaleString()}</div><p className="mt-1 max-w-3xl text-xs text-amber-100/70">{item.providerMessage}</p></div>
            {item.providerReferenceId && <span className="text-xs text-white/45">Provider ref: {item.providerReferenceId}</span>}
            <Button variant="outline" size="sm" disabled title="Status refresh requires the contracted provider's verified status API adapter." className="cursor-not-allowed border-white/10 bg-transparent text-white/35"><RefreshCw className="mr-2 h-3.5 w-3.5" />Refresh unavailable</Button>
          </div>)}
        </div>}
      </section>
    </div>
  );
}
