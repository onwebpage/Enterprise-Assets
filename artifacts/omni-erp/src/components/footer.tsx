import { Link } from "wouter";
import { Twitter, Linkedin, Github } from "lucide-react";
import { legalLinks } from "@/lib/legal-links";
import BrandLogo from "@/components/BrandLogo";

const footerLinks = {
  Products: [
    { label: "Financial Accounting", href: "#" },
    { label: "Sales & CRM", href: "#" },
    { label: "Inventory Management", href: "#" },
    { label: "Manufacturing", href: "#" },
    { label: "HRMS", href: "#" },
    { label: "AI Features", href: "#" },
  ],
  Solutions: [
    { label: "Small Business", href: "#" },
    { label: "Mid-Market", href: "#" },
    { label: "Enterprise", href: "#" },
    { label: "By Industry", href: "#" },
    { label: "White Label", href: "#" },
  ],
  Resources: [
    { label: "Documentation", href: "#" },
    { label: "API Reference", href: "#" },
    { label: "Blog", href: "#" },
    { label: "Case Studies", href: "#" },
    { label: "Webinars", href: "#" },
    { label: "Support", href: "mailto:support@zorvanierp.in" },
  ],
  Company: [
    { label: "About Us", href: "#" },
    { label: "Careers", href: "#" },
    { label: "Security", href: "/legal/information-security" },
    { label: "Privacy Policy", href: "/legal/privacy-policy" },
    { label: "Terms of Service", href: "/legal/terms-conditions" },
  ],
};

export function Footer() {
  return (
    <footer
      id="company"
      className="border-t border-white/[0.05] bg-[#050816] pt-20 pb-10"
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-12 mb-16 md:grid-cols-6 xl:grid-cols-7">
          {/* Brand & Newsletter */}
          <div className="col-span-2 md:col-span-2">
            <Link href="/" className="flex items-center gap-2.5 mb-6 group">
              <BrandLogo className="w-7 h-7 rounded" />
              <span className="text-[18px] font-bold text-white tracking-tight">
                ZorvanI ERP
              </span>
            </Link>
            <p className="text-[14px] text-slate-400 mb-8 max-w-sm leading-relaxed">
              The comprehensive enterprise operating system built for the scale
              and complexity of modern business.
            </p>

            <div className="space-y-3 max-w-sm">
              <div className="text-[12px] font-semibold text-white uppercase tracking-wider">
                Subscribe to our newsletter
              </div>
              <div className="flex gap-2">
                <input
                  type="email"
                  placeholder="name@company.com"
                  className="flex-1 bg-[#0a0f1e] border border-white/10 rounded-lg px-4 py-2.5 text-[14px] text-white placeholder:text-slate-500 focus:outline-none focus:border-primary/50"
                />
                <button className="bg-primary hover:bg-primary/90 text-white px-4 py-2.5 rounded-lg text-[14px] font-medium transition-colors">
                  Subscribe
                </button>
              </div>
            </div>
          </div>

          {/* Links */}
          {Object.entries(footerLinks).map(([category, links]) => (
            <div key={category} className="col-span-1">
              <h3 className="text-[13px] font-semibold text-white mb-5 uppercase tracking-wider">
                {category}
              </h3>
              <ul className="space-y-3.5">
                {links.map((link) => (
                  <li key={link.label}>
                    {link.href.startsWith("/legal/") ? <Link href={link.href} className="text-[14px] text-slate-400 hover:text-white transition-colors">{link.label}</Link> : <a href={link.href} className="text-[14px] text-slate-400 hover:text-white transition-colors">{link.label}</a>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <nav aria-label="Legal & Policies" className="mb-12 border-t border-white/[0.05] pt-8">
          <h3 className="mb-5 text-[13px] font-semibold uppercase tracking-wider text-white">
            <Link href="/legal" className="hover:text-cyan-300">Legal & Policies</Link>
          </h3>
          <ul className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {legalLinks.map(link => <li key={link.slug}>
              <Link href={"/legal/" + link.slug} className="text-[14px] text-slate-400 transition-colors hover:text-white">{link.label}</Link>
            </li>)}
          </ul>
        </nav>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-white/[0.05] flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-[13px] text-slate-500">
            © {new Date().getFullYear()} ZorvanI ERP All rights
            reserved.
          </p>

          <div className="flex items-center gap-5">
            <a
              href="#"
              className="text-slate-500 hover:text-white transition-colors"
            >
              <Twitter className="w-4 h-4" />
            </a>
            <a
              href="#"
              className="text-slate-500 hover:text-white transition-colors"
            >
              <Linkedin className="w-4 h-4" />
            </a>
            <a
              href="#"
              className="text-slate-500 hover:text-white transition-colors"
            >
              <Github className="w-4 h-4" />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
