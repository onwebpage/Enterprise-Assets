const fs=require('fs'), cp=require('child_process'),vm=require('vm');
const p='artifacts/omni-erp/src/lib/legal-documents.json',d=JSON.parse(fs.readFileSync(p,'utf8'));
const src=cp.execFileSync('git',['show','HEAD:artifacts/omni-erp/src/pages/legal.tsx'],{encoding:'utf8'});
let part=src.slice(src.indexOf('const EFFECTIVE_DATE'),src.indexOf('export function LegalPage')).replace('const documents: Record<string, LegalDocument>','const documents');
const orig=vm.runInNewContext(part+';documents')['security-policy'];
orig.updated='2026-12-28';orig.effective=orig.updated;orig.metaDescription='Security Policy for ZorvanI ERP and customer workspaces.';
for(const s of orig.sections){s.paragraphs=(s.paragraphs||[]).map(x=>x.replaceAll('zorvanierp.example','zorvanierp.in'));if(s.bullets)s.bullets=s.bullets.map(x=>x.replaceAll('zorvanierp.example','zorvanierp.in'));}
d['security-policy']=orig;
fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n');
let f='artifacts/omni-erp/src/lib/legal-links.ts',s=fs.readFileSync(f,'utf8');
s=s.replace('  updated: string;','  updated: string;\n  effective?: string;\n  metaDescription?: string;');fs.writeFileSync(f,s);
f='artifacts/omni-erp/src/pages/legal.tsx';s=fs.readFileSync(f,'utf8');
s=s.replace('policy?.summary ?? "Browse ZorvanI ERP legal policies."','policy?.metaDescription ?? policy?.summary ?? "Browse ZorvanI ERP legal policies."');
s=s.replace('  return (\n    <div className="min-h-screen bg-background text-white">','  const effective = new Date((policy.effective ?? policy.updated) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });\n  return (\n    <div className="min-h-screen bg-background text-white">');
s=s.replace('Last updated {displayDate}</span>','Effective {effective}</span><span>Last updated {displayDate}</span>');
s=s.replace('className="mt-4 text-[15px] leading-7 text-slate-300">{paragraph}</p>','className="mt-4 text-[15px] leading-7 text-slate-300"><PolicyText text={paragraph} /></p>');
s=s.replace('{legalLinks.filter(link => link.slug !== slug).map(link =>','{relatedLinks(slug).map(link =>');
s=s.replace('function PolicyNavigation(',`const related: Record<string, string[]> = {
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
  return <>{text.split(/([a-z0-9._%+-]+@zorvanierp\\.in)/gi).map((part, i) =>
    /@zorvanierp\\.in$/i.test(part) ? <a key={i} href={"mailto:" + part} className="text-cyan-300 hover:underline">{part}</a> : part
  )}</>;
}

function PolicyNavigation(`);
fs.writeFileSync(f,s);
f='artifacts/omni-erp/src/components/app/LegalPoliciesAdmin.tsx';s=fs.readFileSync(f,'utf8');
s=s.replace('    if (!query.data) return;','    if (!query.data || dirty) return;');
s=s.replace('  }, [slug, query.data, base]);','  }, [slug, query.data, base, dirty]);');
s=s.replace('    setMessage("");\n    setSlug(value);','    setMessage("");\n    setDirty(false);\n    setSlug(value);');
fs.writeFileSync(f,s);
