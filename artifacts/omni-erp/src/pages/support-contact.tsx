import { useState } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, Copy, LifeBuoy, Mail } from 'lucide-react';
import { Navbar } from '@/components/navbar';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';

const supportEmail = 'support@zorvanierp.in';

export default function SupportContact() {
  const [feedback, setFeedback] = useState('');

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(supportEmail);
      setFeedback('Email address copied.');
    } catch {
      setFeedback('Select the email address above to copy it.');
    }
  }

  return <div className="min-h-screen bg-background text-white">
    <Navbar />
    <main className="mx-auto max-w-3xl px-4 pb-20 pt-32 sm:px-6">
      <Link href="/" className="mb-8 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Back to ZorvanI ERP
      </Link>
      <div className="mb-5 inline-flex rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-3 text-cyan-300">
        <LifeBuoy className="h-6 w-6" />
      </div>
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Contact Support</h1>
      <p className="mt-4 text-lg leading-8 text-slate-300">Contact the ZorvanI ERP support team for help with your account, billing or the application.</p>
      <section className="mt-10 rounded-2xl border border-white/10 bg-[#0a0f1e] p-5 sm:p-8">
        <h2 className="text-xl font-semibold">Email support</h2>
        <p className="mt-3 break-all text-cyan-300">{supportEmail}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild><a href={'mailto:' + supportEmail}><Mail className="mr-2 h-4 w-4" /> Open email app</a></Button>
          <Button variant="outline" onClick={() => void copyEmail()}><Copy className="mr-2 h-4 w-4" /> Copy email address</Button>
        </div>
        <p role="status" className="mt-3 text-sm text-slate-300">{feedback}</p>
      </section>
      <section className="mt-10">
        <h2 className="text-xl font-semibold">What to include</h2>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-slate-300">
          <li>Your organization name and account email.</li>
          <li>A short subject and description of the issue.</li>
          <li>The affected feature and when the issue occurred.</li>
        </ul>
      </section>
    </main>
    <Footer />
  </div>;
}
