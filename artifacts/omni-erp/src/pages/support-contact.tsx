import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, CheckCircle2, LifeBuoy, Paperclip } from 'lucide-react';
import { Navbar } from '@/components/navbar';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { API_BASE } from '@/lib/api';

const initialForm = {
  customerName: '', companyName: '', email: '', mobile: '', category: 'general',
  subject: '', description: '', priority: 'medium',
};
const categories = [
  ['general', 'General'], ['billing', 'Billing'], ['technical', 'Technical'], ['feature', 'Feature Request'],
];
const priorities = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['critical', 'Critical']];
const selectStyle = 'w-full rounded-md border border-white/15 bg-[#101625] px-3 py-2 text-sm text-white';
const maxFileSize = 5 * 1024 * 1024;

function readAttachment(file: File): Promise<{ name: string; type: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      if (comma < 0) { reject(new Error('Could not read attachment.')); return; }
      resolve({ name: file.name, type: file.type || 'application/octet-stream', base64: result.slice(comma + 1) });
    };
    reader.onerror = () => reject(new Error('Could not read attachment.'));
    reader.readAsDataURL(file);
  });
}

export default function SupportContact() {
  const [form, setForm] = useState(initialForm);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [ticketNumber, setTicketNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Create Support Ticket | ZorvanI ERP';
    window.scrollTo(0, 0);
    return () => { document.title = previousTitle; };
  }, []);

  function update(key: keyof typeof initialForm, value: string) {
    setForm(current => ({ ...current, [key]: value }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    if (file && file.size > maxFileSize) { setError('Choose a file up to 5 MB.'); return; }
    setSubmitting(true);
    try {
      const attachment = file ? await readAttachment(file) : undefined;
      const response = await fetch(API_BASE + '/support/tickets', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, attachment }),
      });
      const result = await response.json().catch(() => ({})) as { ticketNumber?: string; error?: string };
      if (!response.ok || !result.ticketNumber) throw new Error(result.error || 'Could not submit your ticket. Please try again.');
      setTicketNumber(result.ticketNumber);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not submit your ticket. Please try again.');
    } finally { setSubmitting(false); }
  }
  return <div className="min-h-screen bg-background text-white">
    <Navbar />
    <main className="mx-auto max-w-4xl px-4 pb-20 pt-28 sm:px-6 sm:pt-32">
      <Link href="/" className="mb-7 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Back to ZorvanI ERP
      </Link>
      <div className="mb-5 inline-flex rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-3 text-cyan-300"><LifeBuoy className="h-6 w-6" /></div>
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Create Support Ticket</h1>
      <p className="mt-4 text-lg leading-8 text-slate-300">Tell us what you need help with. Our support team will use your email to respond.</p>
      {ticketNumber ? <section role="status" className="mt-8 rounded-2xl border border-emerald-400/25 bg-[#0a0f1e] p-6 sm:p-8">
        <CheckCircle2 className="mb-4 h-8 w-8 text-emerald-400" />
        <h2 className="text-2xl font-semibold">Ticket submitted successfully</h2>
        <p className="mt-3 text-slate-300">Your Ticket ID is</p>
        <p className="mt-2 break-all rounded-lg bg-white/5 p-3 font-mono text-cyan-300">{ticketNumber}</p>
        <p className="mt-3 text-sm text-slate-400">Keep this ID for correspondence with support.</p>
        <Button className="mt-5" onClick={() => { setTicketNumber(''); setForm(initialForm); setFile(null); setError(''); }}>Create another ticket</Button>
      </section> : <form onSubmit={submit} className="mt-8 space-y-6 rounded-2xl border border-white/10 bg-[#0a0f1e] p-5 sm:p-8">
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Customer details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {([
              ['customerName', 'Customer Name', 'text', 200],
              ['companyName', 'Company / Business Name', 'text', 200],
              ['email', 'Email Address', 'email', 254],
              ['mobile', 'Mobile Number', 'tel', 40],
            ] as const).map(([key, label, type, max]) => <div key={key} className="space-y-2">
              <Label htmlFor={key}>{label}</Label>
              <Input id={key} type={type} maxLength={max} required value={form[key]} onChange={e => update(key, e.target.value)} />
            </div>)}
          </div>
        </section>
        <section className="space-y-4 border-t border-white/10 pt-6">
          <h2 className="text-xl font-semibold">Problem details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="category">Problem Category</Label>
              <select id="category" className={selectStyle} value={form.category} onChange={e => update('category', e.target.value)}>
                {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></div>
            <div className="space-y-2"><Label htmlFor="priority">Priority</Label>
              <select id="priority" className={selectStyle} value={form.priority} onChange={e => update('priority', e.target.value)}>
                {priorities.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></div>
          </div>
          <div className="space-y-2"><Label htmlFor="subject">Subject</Label>
            <Input id="subject" required maxLength={200} value={form.subject} onChange={e => update('subject', e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="description">Detailed Problem Description</Label>
            <Textarea id="description" required rows={6} maxLength={20000} value={form.description} onChange={e => update('description', e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="attachment"><Paperclip className="mr-1 inline h-4 w-4" /> Screenshot / File Attachment</Label>
            <Input id="attachment" type="file" onChange={e => {
              const selected = e.target.files?.[0] ?? null;
              if (selected && selected.size > maxFileSize) { setError('Choose a file up to 5 MB.'); e.target.value = ''; setFile(null); }
              else { setFile(selected); setError(''); }
            }} />
            <p className="text-xs text-slate-400">Optional. One file, up to 5 MB.</p>
          </div>
        </section>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <Button type="submit" disabled={submitting} className="w-full sm:w-auto">{submitting ? 'Submitting…' : 'Submit Ticket'}</Button>
      </form>}
    </main>
    <Footer />
  </div>;
}
