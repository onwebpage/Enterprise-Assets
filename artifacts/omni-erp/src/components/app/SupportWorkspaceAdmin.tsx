import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { adminFetch, adminDownload } from "@/contexts/adminAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Ticket = {
  id: number; ticket_number: string; subject: string; description: string | null;
  reporter_name: string | null; reporter_email: string | null; org_name: string | null;
  category: string; status: string; priority: string; assigned_to: string | null;
  resolution: string | null; created_at: string; updated_at: string;
  first_response_at?: string | null; resolved_at?: string | null;
  company_name?: string | null; mobile_number?: string | null; attachment_name?: string | null;
};
type Event = { id: string; kind: string; body: string; actor: string; created_at: string; details: Record<string, unknown> };
type Metrics = { total: number; pending: number; resolved: number; overdue: number; overdueHours: number };
type Staff = { username: string; display_name: string };
const statuses = ["open", "in_progress", "waiting_for_customer", "resolved", "closed"];
const priorities = ["low", "medium", "high", "critical"];
const label = (s: string) => s.replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
const date = (s?: string | null) => s ? new Date(s).toLocaleString() : "—";
const duration = (start: string, end?: string | null) => {
  if (!end) return "—";
  const mins = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 60000));
  return mins < 60 ? mins + " min" : (mins / 60).toFixed(1) + " hr";
};
const selectClass = "w-full rounded-lg border border-white/15 bg-[#101625] px-3 py-2 text-sm text-white";
const fetchData = <T,>(path: string) => adminFetch<{ data: T }>("/support-workspace" + path).then(r => r.data);

export default function SupportWorkspaceAdmin() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ subject: "", description: "", reporterName: "", reporterEmail: "", category: "general", priority: "medium" });
  const [edit, setEdit] = useState<{ status: string; priority: string; assignedTo: string; resolution: string } | null>(null);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState("reply");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const metrics = useQuery({ queryKey: ["support-metrics"], queryFn: () => fetchData<Metrics>("/analytics") });
  const staff = useQuery({ queryKey: ["support-staff"], queryFn: () => fetchData<Staff[]>("/staff") });
  const qs = new URLSearchParams({ search, status, priority, page: String(page) }).toString();
  const list = useQuery({ queryKey: ["support-workspace-list", qs], refetchInterval: 5000, queryFn: () =>
    adminFetch<{ data: Ticket[]; total: number }>("/support-workspace/tickets?" + qs) });
  const detail = useQuery({ queryKey: ["support-workspace-detail", selected],
    queryFn: () => fetchData<{ ticket: Ticket; events: Event[] }>("/tickets/" + selected),
    enabled: selected !== null });
  const ticket = detail.data?.ticket;
  async function downloadAttachment(id: number, name: string) {
    try {
      const blob = await adminDownload("/support-workspace/tickets/" + id + "/attachment");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = name; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not download attachment."); }
  }
  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["support-metrics"] }),
      qc.invalidateQueries({ queryKey: ["support-workspace-list"] }),
      qc.invalidateQueries({ queryKey: ["support-workspace-detail"] }),
    ]);
  }
  async function call(path: string, method: string, body: unknown) {
    setBusy(true); setNotice("");
    try {
      const result = await adminFetch<{ data?: Ticket }>("/support-workspace" + path, { method, body: JSON.stringify(body) });
      await refresh(); setNotice("Saved successfully."); return result;
    } catch (e) { setNotice(e instanceof Error ? e.message : "Request failed"); return null; }
    finally { setBusy(false); }
  }
  function open(t: Ticket) {
    setSelected(t.id); setCreating(false); setMessage(""); setNotice(""); setKind("reply");
    setEdit({ status: t.status, priority: t.priority,
      assignedTo: t.assigned_to ?? "", resolution: t.resolution ?? "" });
  }
  async function create() {
    const result = await call("/tickets", "POST", form);
    if (result?.data) {
      open(result.data); setNotice("Ticket created.");
      setForm({ subject: "", description: "", reporterName: "", reporterEmail: "", category: "general", priority: "medium" });
    }
  }
  return <div className="space-y-5 text-white">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">Support Ticket Management</h2><p className="text-sm text-white/60">Manage requests, conversations and service activity.</p></div>
      <Button onClick={() => { setCreating(true); setSelected(null); setNotice(""); }}>New ticket</Button>
    </div>
    {metrics.isError && <p className="text-sm text-red-300">Ticket analytics are unavailable.</p>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {(["total", "pending", "resolved", "overdue"] as const).map(key => <div key={key} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
        <p className="text-sm capitalize text-white/60">{key}</p><p className="mt-1 text-2xl font-semibold">{metrics.data?.[key] ?? "—"}</p>
      </div>)}
    </div>
    <p className="text-xs text-white/50">Overdue means an unresolved ticket older than {metrics.data?.overdueHours ?? 48} hours.</p>
    {notice && <p role="status" className="rounded-lg bg-white/5 p-3 text-sm text-cyan-200">{notice}</p>}
    {creating && <section className="space-y-3 rounded-xl border border-white/10 p-4">
      <h3 className="font-semibold">Create ticket</h3>
      {(["subject", "reporterName", "reporterEmail", "category"] as const).map(key => <div key={key}>
        <Label htmlFor={"new-" + key}>{label(key.replace(/([A-Z])/g, " $1"))}</Label>
        <Input id={"new-" + key} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} />
      </div>)}
      <Label htmlFor="new-description">Description</Label><Textarea id="new-description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
      <Label htmlFor="new-priority">Priority</Label><select id="new-priority" className={selectClass} value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>
        {priorities.map(p => <option key={p} value={p}>{label(p)}</option>)}</select>
      <div className="flex gap-2"><Button disabled={busy || !form.subject.trim() || !form.description.trim() || !form.reporterEmail.trim()} onClick={() => void create()}>Create ticket</Button>
        <Button variant="outline" onClick={() => setCreating(false)}>Cancel</Button></div>
    </section>}
    <div className="grid gap-3 sm:grid-cols-3">
      <div><Label htmlFor="ticket-search">Search</Label><Input id="ticket-search" placeholder="Subject, ID or email" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
      <div><Label htmlFor="ticket-status">Status</Label><select id="ticket-status" className={selectClass} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All statuses</option>{statuses.map(s => <option key={s} value={s}>{label(s)}</option>)}</select></div>
      <div><Label htmlFor="ticket-priority">Priority</Label><select id="ticket-priority" className={selectClass} value={priority} onChange={e => { setPriority(e.target.value); setPage(1); }}>
        <option value="">All priorities</option>{[...priorities, "urgent"].map(p => <option key={p} value={p}>{label(p)}</option>)}</select></div>
    </div>
    {list.isError ? <p className="text-red-300">Could not load tickets. <button onClick={() => void list.refetch()}>Retry</button></p> :
      list.isLoading ? <p>Loading tickets…</p> : <div className="grid gap-2">
        {list.data?.data.map(t => <button key={t.id} onClick={() => open(t)} className={"rounded-lg border p-3 text-left " + (selected === t.id ? "border-cyan-400/50 bg-cyan-400/5" : "border-white/10 hover:bg-white/5")}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{t.subject}</span><span className="text-xs text-cyan-300">{label(t.status)}</span></div>
          <p className="mt-1 break-words text-xs text-white/55">{t.ticket_number} · {label(t.priority)} · {t.reporter_email ?? "No email"}</p>
        </button>)}
        {!list.data?.data.length && <p className="text-sm text-white/60">No matching tickets.</p>}
      </div>}
    <div className="flex items-center gap-3"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span className="text-sm text-white/60">Page {page}</span><Button variant="outline" disabled={page * 50 >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button></div>
    {selected !== null && <section className="space-y-4 rounded-xl border border-white/10 p-4">
      {detail.isLoading ? <p>Loading conversation…</p> : detail.isError ? <p className="text-red-300">Could not load conversation.</p> : ticket && edit && <>
        <div><h3 className="text-lg font-semibold">{ticket.subject}</h3><p className="break-words text-xs text-white/55">{ticket.ticket_number} · {ticket.reporter_email} · {ticket.category}</p></div>
        <div className="grid gap-2 text-sm text-white/75 sm:grid-cols-2">
          <p>Customer: {ticket.reporter_name || "—"}</p><p>Company: {ticket.company_name || ticket.org_name || "—"}</p>
          <p>Mobile: {ticket.mobile_number || "—"}</p>
        </div>
        {ticket.attachment_name && <Button variant="outline" onClick={() => void downloadAttachment(ticket.id, ticket.attachment_name!)}>
          Download attachment · {ticket.attachment_name}
        </Button>}
        <p className="whitespace-pre-wrap text-sm text-white/75">{ticket.description}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="edit-status">Status</Label><select id="edit-status" className={selectClass} value={edit.status} onChange={e => setEdit({ ...edit, status: e.target.value })}>{statuses.map(s => <option key={s} value={s}>{label(s)}</option>)}</select></div>
          <div><Label htmlFor="edit-priority">Priority</Label><select id="edit-priority" className={selectClass} value={edit.priority} onChange={e => setEdit({ ...edit, priority: e.target.value })}>{(edit.priority === "urgent" ? [...priorities, "urgent"] : priorities).map(p => <option key={p} value={p}>{label(p)}</option>)}</select></div>
          <div><Label htmlFor="edit-assignee">Assigned to</Label><select id="edit-assignee" className={selectClass} value={edit.assignedTo} onChange={e => setEdit({ ...edit, assignedTo: e.target.value })}>
            <option value="">Unassigned</option>{edit.assignedTo && !staff.data?.some(s => s.username === edit.assignedTo) && <option value={edit.assignedTo}>{edit.assignedTo}</option>}{staff.data?.map(s => <option key={s.username} value={s.username}>{s.display_name || s.username}</option>)}</select></div>
        </div>
        <Label htmlFor="resolution">Resolution</Label><Textarea id="resolution" value={edit.resolution} onChange={e => setEdit({ ...edit, resolution: e.target.value })} />
        <Button disabled={busy} onClick={() => void call("/tickets/" + selected, "PATCH", edit)}>Save changes</Button>
        <h4 className="font-semibold">Activity and conversation</h4>
        <p className="text-xs text-white/55">First response {duration(ticket.created_at, detail.data?.events.find(e => e.kind === "reply")?.created_at)} · Resolution {duration(ticket.created_at, detail.data?.events.filter(e => e.kind === "status" && ["resolved", "closed"].includes(String(e.details.status))).at(-1)?.created_at)}</p>
        <div className="space-y-2">{detail.data?.events.map(e => <div key={e.id} className={"rounded-lg border p-3 " + (e.kind === "note" ? "border-amber-400/30 bg-amber-400/5" : "border-white/10")}>
          <p className="text-xs text-white/55">{e.kind === "note" ? "Private note" : label(e.kind)} · {e.actor} · {date(e.created_at)}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{e.body}</p></div>)}</div>
        <Label htmlFor="message-kind">Message type</Label><select id="message-kind" className={selectClass} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="reply">Customer reply</option><option value="note">Private internal note</option></select>
        <Label htmlFor="ticket-message">Message</Label><Textarea id="ticket-message" rows={4} value={message} onChange={e => setMessage(e.target.value)} />
        <Button disabled={busy || !message.trim()} onClick={async () => {
          if (await call("/tickets/" + selected + "/messages", "POST", { kind, body: message })) setMessage("");
        }}>{kind === "note" ? "Add private note" : "Send reply"}</Button>
      </>}
    </section>}
  </div>;
}
