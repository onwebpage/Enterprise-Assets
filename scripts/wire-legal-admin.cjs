const fs=require('fs'),p='artifacts/omni-erp/src/pages/app/admin.tsx';
let s=fs.readFileSync(p,'utf8');
s="import LegalPoliciesAdmin from '@/components/app/LegalPoliciesAdmin';\n"+s;
s=s.replace("  { id: 'settings',", "  { id: 'legal', label: 'Legal & Policies', icon: FileText, comp: LegalPoliciesAdmin },\n  { id: 'settings',");
fs.writeFileSync(p,s);
