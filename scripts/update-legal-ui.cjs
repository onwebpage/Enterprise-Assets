const fs=require('fs');
let p='artifacts/omni-erp/src/App.tsx', s=fs.readFileSync(p,'utf8');
s=s.replace("import { LegalPage } from '@/pages/legal';","import { LegalPage, LegalDirectory } from '@/pages/legal';");
s=s.replace('      {/* Protected app routes */','      <Route path="/legal" component={LegalDirectory} />\n      <Route path="/legal/:slug">{params => <LegalPage slug={params.slug} />}</Route>\n\n      {/* Protected app routes */');
fs.writeFileSync(p,s);
p='artifacts/omni-erp/src/components/footer.tsx'; s=fs.readFileSync(p,'utf8');
s=s.replace('  Legal: legalLinks.map((link) => ({ label: link.label, href: `/legal/${link.slug}` })),\r\n','').replace('  Legal: legalLinks.map((link) => ({ label: link.label, href: `/legal/${link.slug}` })),\n','');
s=s.replace('{ label: "Security", href: "#" }','{ label: "Security", href: "/legal/information-security" }').replace('{ label: "Privacy Policy", href: "#" }','{ label: "Privacy Policy", href: "/legal/privacy-policy" }').replace('{ label: "Terms of Service", href: "#" }','{ label: "Terms of Service", href: "/legal/terms-conditions" }');
s=s.replace('{link.href.startsWith("/legal/") ?', '{link.href.startsWith("/legal/") ?');
const marker='        {/* Bottom Bar */}';
s=s.replace(marker,`        <nav aria-label="Legal & Policies" className="mb-12 border-t border-white/[0.05] pt-8">
          <h3 className="mb-5 text-[13px] font-semibold uppercase tracking-wider text-white">
            <Link href="/legal" className="hover:text-cyan-300">Legal & Policies</Link>
          </h3>
          <ul className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {legalLinks.map(link => <li key={link.slug}>
              <Link href={"/legal/" + link.slug} className="text-[14px] text-slate-400 transition-colors hover:text-white">{link.label}</Link>
            </li>)}
          </ul>
        </nav>

`+marker);
s=s.replace('className="text-slate-500 hover:text-white transition-colors"','className="text-slate-500 hover:text-white transition-colors"');
fs.writeFileSync(p,s);
