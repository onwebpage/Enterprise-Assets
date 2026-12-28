import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { adminFetch } from "@/contexts/adminAuth";
import { legalLinks, type LegalDocument } from "@/lib/legal-links";
import defaults from "@/lib/legal-documents.json";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Revision = { id: string; slug: string; document: LegalDocument; publishedAt: string; publishedBy: string };
type DraftSection = { heading: string; paragraphs: string; bullets: string };
type Draft = Omit<LegalDocument, "sections"> & { sections: DraftSection[] };

function toDraft(doc: LegalDocument): Draft {
  return { ...doc, sections: doc.sections.map(s => ({
    heading: s.heading, paragraphs: s.paragraphs.join("\n\n"), bullets: (s.bullets ?? []).join("\n"),
  })) };
}
function toDocument(draft: Draft): LegalDocument {
  return { ...draft, updated: new Date().toISOString().slice(0, 10), sections: draft.sections.map(s => {
    const bullets = s.bullets.split("\n").map(v => v.trim()).filter(Boolean);
    return { heading: s.heading.trim(), paragraphs: s.paragraphs.split(/\n\s*\n/).map(v => v.trim()).filter(Boolean),
      ...(bullets.length ? { bullets } : {}) };
  }) };
}

export default function LegalPoliciesAdmin() {
  const client = useQueryClient();
  const [slug, setSlug] = useState<string>(legalLinks[0].slug);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["admin-legal-policies"],
    queryFn: () => adminFetch<{ data: Revision[] }>("/legal-policies").then(r => r.data),
    retry: 1,
  });
  const revisions = (query.data ?? []).filter(r => r.slug === slug);
  const base = (defaults as Record<string, LegalDocument>)[slug];
  useEffect(() => {
    if (!query.data || dirty) return;
    const latest = query.data.find(r => r.slug === slug);
    setDraft(toDraft(latest?.document ?? base));
    setDirty(false);
    setPreview(false);
  }, [slug, query.data, base, dirty]);

  function update(patch: Partial<Draft>) {
    setDraft(current => current ? { ...current, ...patch } : current);
    setDirty(true);
    setMessage("");
  }
  function changeSlug(value: string) {
    if (dirty && !window.confirm("Discard the unpublished changes?")) return;
    setMessage("");
    setDirty(false);
    setSlug(value);
  }
  function changeSection(index: number, patch: Partial<DraftSection>) {
    if (draft) update({ sections: draft.sections.map((s, i) => i === index ? { ...s, ...patch } : s) });
  }
  async function publish() {
    if (!draft) return;
    const document = toDocument(draft);
    if (!document.title.trim() || !document.eyebrow.trim() || !document.summary.trim() ||
      !document.sections.length || document.sections.some(s => !s.heading || (!s.paragraphs.length && !s.bullets?.length))) {
      setMessage("Complete the title, summary and each section before publishing."); return;
    }
    if (!window.confirm("Publish this revision to the public policy page?")) return;
    setBusy(true); setMessage("");
    try {
      await adminFetch("/legal-policies/" + encodeURIComponent(slug), {
        method: "POST", body: JSON.stringify({ document }),
      });
      setDirty(false);
      await client.invalidateQueries({ queryKey: ["admin-legal-policies"] });
      await client.invalidateQueries({ queryKey: ["public-legal", slug] });
      setMessage("Policy published. Previous revisions remain in history.");
      setPreview(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not publish policy.");
    } finally { setBusy(false); }
  }
  if (query.isLoading) return <p className="text-sm text-white/60">Loading policies…</p>;
  if (query.isError) return <div className="space-y-3"><p className="text-sm text-red-300">Could not load policy history.</p><Button onClick={() => void query.refetch()}>Retry</Button></div>;
  return <div className="space-y-5 text-white">
    <div><h2 className="text-xl font-semibold">Legal & Policies</h2><p className="mt-1 text-sm text-white/60">Edit and publish public policies. Each publication retains the previous revision.</p></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="policy-select">Policy</Label>
        <select id="policy-select" value={slug} onChange={e => changeSlug(e.target.value)} className="w-full rounded-lg border border-white/15 bg-[#101625] p-2 text-sm">
          {legalLinks.map(l => <option key={l.slug} value={l.slug}>{l.label}</option>)}
        </select>
      </div>
      <div className="space-y-2"><Label htmlFor="policy-history">Published history</Label>
        <select id="policy-history" value="" onChange={e => {
          const revision = revisions.find(r => r.id === e.target.value);
          if (!revision || (dirty && !window.confirm("Replace the unpublished changes?"))) return;
          setDraft(toDraft(revision.document)); setDirty(true); setMessage("Revision loaded into the editor. Publish to apply it.");
        }} className="w-full rounded-lg border border-white/15 bg-[#101625] p-2 text-sm">
          <option value="">Select a revision to restore</option>
          {revisions.map(r => <option key={r.id} value={r.id}>{new Date(r.publishedAt).toLocaleString()} · {r.publishedBy}</option>)}
        </select>
      </div>
    </div>
    <a href={"/legal/" + slug} target="_blank" rel="noreferrer" className="text-sm text-cyan-300 underline">Open public page</a>
    {draft && <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="policy-title">Page title</Label><Input id="policy-title" value={draft.title} maxLength={150} onChange={e => update({ title: e.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="policy-effective">Effective date</Label><Input id="policy-effective" type="date" value={draft.effective ?? draft.updated} onChange={e => update({ effective: e.target.value })} /></div>
      </div>
      <div className="space-y-2"><Label htmlFor="policy-eyebrow">Page category</Label><Input id="policy-eyebrow" value={draft.eyebrow} maxLength={150} onChange={e => update({ eyebrow: e.target.value })} /></div>
      <div className="space-y-2"><Label htmlFor="policy-summary">Introduction</Label><Textarea id="policy-summary" value={draft.summary} maxLength={1000} onChange={e => update({ summary: e.target.value })} /></div>
      <div className="space-y-2"><Label htmlFor="policy-meta">Search description</Label><Textarea id="policy-meta" value={draft.metaDescription ?? ""} maxLength={320} onChange={e => update({ metaDescription: e.target.value || undefined })} /></div>
      <div className="space-y-4">
        {draft.sections.map((section, i) => <fieldset key={i} className="space-y-3 rounded-xl border border-white/10 p-4">
          <legend className="px-2 text-sm font-medium">Section {i + 1}</legend>
          <Label htmlFor={"heading-" + i}>Heading</Label><Input id={"heading-" + i} value={section.heading} maxLength={250} onChange={e => changeSection(i, { heading: e.target.value })} />
          <Label htmlFor={"paragraphs-" + i}>Paragraphs, separated by a blank line</Label><Textarea id={"paragraphs-" + i} rows={6} value={section.paragraphs} onChange={e => changeSection(i, { paragraphs: e.target.value })} />
          <Label htmlFor={"bullets-" + i}>Bullet points, one per line</Label><Textarea id={"bullets-" + i} rows={3} value={section.bullets} onChange={e => changeSection(i, { bullets: e.target.value })} />
          <Button variant="outline" size="sm" onClick={() => update({ sections: draft.sections.filter((_, n) => n !== i) })}>Remove section</Button>
        </fieldset>)}
        <Button variant="outline" onClick={() => update({ sections: [...draft.sections, { heading: "", paragraphs: "", bullets: "" }] })}>Add section</Button>
      </div>
      <div className="flex flex-wrap gap-3"><Button variant="outline" onClick={() => setPreview(!preview)}>{preview ? "Hide preview" : "Preview"}</Button>
        <Button disabled={!dirty || busy} onClick={() => void publish()}>{busy ? "Publishing…" : "Publish revision"}</Button></div>
      {preview && <article className="space-y-4 rounded-xl border border-white/15 bg-[#0a0f1e] p-5">
        <h3 className="text-2xl font-semibold">{draft.title}</h3><p>{draft.summary}</p>
        {toDocument(draft).sections.map((s, i) => <section key={i}><h4 className="font-semibold">{s.heading}</h4>{s.paragraphs.map((p, n) => <p key={n} className="mt-2 text-sm text-white/70">{p}</p>)}<ul className="list-disc pl-5">{s.bullets?.map((p, n) => <li key={n}>{p}</li>)}</ul></section>)}
      </article>}
    </>}
    {message && <p role="status" className="text-sm text-cyan-300">{message}</p>}
  </div>;
}
