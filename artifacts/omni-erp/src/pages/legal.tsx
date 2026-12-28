import { ArrowLeft, CalendarDays, ChevronRight, FileText } from "lucide-react";
import { useEffect } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { legalLinks, type LegalDocument } from "@/lib/legal-links";
import defaults from "@/lib/legal-documents.json";
import { API_BASE } from "@/lib/api";

const documents: Record<string, LegalDocument> = defaults;

function useDocumentMetadata(title: string, description: string, path: string) {
  useEffect(() => {
    document.title = title + " | ZorvanI ERP";
    const setMeta = (selector: string, attribute: string, value: string) => {
      let element = document.head.querySelector<HTMLMetaElement>(selector);
      if (!element) {
        element = document.createElement("meta");
        const match = selector.match(/(name|property)="([^"]+)"/);
        if (match) element.setAttribute(match[1], match[2]);
        document.head.appendChild(element);
      }
      element.setAttribute(attribute, value);
    };
    setMeta('meta[name="description"]', "content", description);
    setMeta('meta[property="og:title"]', "content", title + " | ZorvanI ERP");
    setMeta('meta[property="og:description"]', "content", description);
    setMeta('meta[name="twitter:title"]', "content", title + " | ZorvanI ERP");
    setMeta('meta[name="twitter:description"]', "content", description);
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = "https://zorvanierp.in" + path;
  }, [title, description, path]);
}

export function LegalPage({ slug }: { slug: string }) {
  const { data } = useQuery({
    queryKey: ["public-legal", slug],
    queryFn: async () => {
      const response = await fetch(API_BASE + "/legal/" + encodeURIComponent(slug));
      if (!response.ok) throw new Error("Policy unavailable");
      const result = await response.json() as { document: LegalDocument | null };
      return result.document;
    },
    retry: false,
    staleTime: 30_000,
  });
  const policy = data ?? documents[slug];
  useDocumentMetadata(policy?.title ?? "Policy not found", policy?.metaDescription ?? policy?.summary ?? "Browse ZorvanI ERP legal policies.", "/legal/" + slug);
  if (!policy) return <LegalDirectory />;
  const date = new Date(policy.updated + "T12:00:00Z");
  const displayDate = Number.isNaN(date.getTime()) ? policy.updated : date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const effective = new Date((policy.effective ?? policy.updated) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="min-h-screen bg-background text-white">
      <Navbar />
      <main>
        <header className="border-b border-white/[0.06] bg-[#070b19] px-4 pb-12 pt-32 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1180px]">
            <Link href="/legal" className="mb-8 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Legal & Policies</Link>
            <div className="max-w-3xl">
              <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">{policy.eyebrow}</p>
              <h1 className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">{policy.title}</h1>
              <p className="mt-6 text-lg leading-8 text-slate-300">{policy.summary}</p>
              <div className="mt-7 flex flex-wrap items-center gap-5 text-sm text-slate-400">
                <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 text-cyan-300" />Effective {effective}</span><span>Last updated {displayDate}</span>
                <span className="inline-flex items-center gap-2"><FileText className="h-4 w-4 text-cyan-300" />ZorvanI ERP</span>
              </div>
            </div>
          </div>
        </header>
        <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:px-8 lg:py-16">
          <aside className="self-start lg:sticky lg:top-24">
            <details className="rounded-xl border border-white/10 p-3 lg:hidden">
              <summary className="cursor-pointer text-sm font-medium text-white">Browse legal policies</summary>
              <PolicyNavigation slug={slug} />
            </details>
            <div className="hidden lg:block">
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Legal library</p>
              <PolicyNavigation slug={slug} />
            </div>
          </aside>
          <article className="min-w-0 max-w-3xl">
            <div className="space-y-10">
              {policy.sections.map((section, index) => (
                <section key={index} className="scroll-mt-24">
                  <h2 className="text-xl font-semibold tracking-tight text-white">{section.heading}</h2>
                  {section.paragraphs.map((paragraph, i) => <p key={i} className="mt-4 text-[15px] leading-7 text-slate-300"><PolicyText text={paragraph} /></p>)}
                  {section.bullets?.length ? <ul className="mt-4 space-y-3">{section.bullets.map((bullet, i) => <li key={i} className="flex gap-3 text-[15px] leading-7 text-slate-300"><ChevronRight aria-hidden className="mt-1.5 h-4 w-4 shrink-0 text-cyan-300" />{bullet}</li>)}</ul> : null}
                </section>
              ))}
            </div>
            <div className="mt-12 rounded-xl border border-cyan-400/15 bg-cyan-400/[0.05] p-5">
              <p className="text-sm leading-6 text-slate-300">Questions about this document? Contact <a className="font-medium text-cyan-300 hover:underline" href="mailto:legal@zorvanierp.in">legal@zorvanierp.in</a>.</p>
            </div>
            <section className="mt-10">
              <h2 className="text-xl font-semibold text-white">Related policies</h2>
              <div className="mt-4 flex flex-wrap gap-3">
                {relatedLinks(slug).map(link => <Link key={link.slug} href={"/legal/" + link.slug} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 hover:border-cyan-400/40 hover:text-white">{link.label}</Link>)}
              </div>
            </section>
          </article>
        </div>
      </main>
      <Footer />
    </div>
  );
}

const related: Record<string, string[]> = {
  "terms-conditions": ["subscription-billing", "acceptable-use", "intellectual-property", "cancellation-policy"],
  "privacy-policy": ["data-processing-agreement", "cookie-policy", "data-retention-policy"],
  "refund-policy": ["cancellation-policy", "subscription-billing", "service-level-agreement"],
  "cancellation-policy": ["refund-policy", "subscription-billing", "data-retention-policy"],
  "cookie-policy": ["privacy-policy", "data-processing-agreement"],
  "subscription-billing": ["refund-policy", "cancellation-policy", "terms-conditions"],
  "acceptable-use": ["terms-conditions", "account-security", "intellectual-property"],
  "data-processing-agreement": ["privacy-policy", "information-security", "data-retention-policy"],
  "information-security": ["account-security", "data-processing-agreement", "privacy-policy"],
  "data-retention-policy": ["privacy-policy", "data-processing-agreement", "cancellation-policy"],
  "service-level-agreement": ["subscription-billing", "refund-policy", "third-party-integration"],
  "intellectual-property": ["terms-conditions", "acceptable-use", "legal-notice-contact"],
  "account-security": ["information-security", "acceptable-use", "privacy-policy"],
  "third-party-integration": ["data-processing-agreement", "acceptable-use", "service-level-agreement"],
};
function relatedLinks(slug: string) {
  return legalLinks.filter(link => (related[slug] ?? ["terms-conditions", "privacy-policy", "legal-notice-contact"]).includes(link.slug) && link.slug !== slug);
}
function PolicyText({ text }: { text: string }) {
  return <>{text.split(/([a-z0-9._%+-]+@zorvanierp\.in)/gi).map((part, i) =>
    /@zorvanierp\.in$/i.test(part) ? <a key={i} href={"mailto:" + part} className="text-cyan-300 hover:underline">{part}</a> : part
  )}</>;
}

function PolicyNavigation({ slug }: { slug: string }) {
  return <nav aria-label="Legal pages" className="mt-3 grid gap-1">{legalLinks.map(link =>
    <Link key={link.slug} href={"/legal/" + link.slug} aria-current={link.slug === slug ? "page" : undefined}
      className={link.slug === slug ? "rounded-lg bg-white/[0.08] px-3 py-2 text-sm text-white" : "rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-white/[0.04] hover:text-white"}>{link.label}</Link>
  )}</nav>;
}

export function LegalDirectory() {
  useDocumentMetadata("Legal & Policies", "Browse the terms, privacy, billing and service policies for ZorvanI ERP.", "/legal");
  return <div className="min-h-screen bg-background text-white"><Navbar /><main className="mx-auto max-w-[1180px] px-4 pb-16 pt-32 sm:px-6 lg:px-8">
    <Link href="/" className="mb-8 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Back to ZorvanI ERP</Link>
    <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Legal & Policies</h1>
    <p className="mt-4 max-w-2xl text-lg leading-8 text-slate-300">Find the policies and agreements that govern your use of ZorvanI ERP.</p>
    <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{legalLinks.map(link => <Link key={link.slug} href={"/legal/" + link.slug} className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#0a0f1e] p-5 text-sm font-medium text-slate-200 hover:border-cyan-400/40 hover:text-white"><FileText className="h-5 w-5 shrink-0 text-cyan-300" />{link.label}<ChevronRight className="ml-auto h-4 w-4 shrink-0" /></Link>)}</div>
  </main><Footer /></div>;
}
