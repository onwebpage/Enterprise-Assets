const fs=require('fs');
let p='artifacts/omni-erp/src/pages/app/admin.tsx',s=fs.readFileSync(p,'utf8');
s="import SupportWorkspaceAdmin from '@/components/app/SupportWorkspaceAdmin';\n"+s;
s=s.replace("icon: HeadphonesIcon,   comp: SupportTicketsTab","icon: HeadphonesIcon,   comp: SupportWorkspaceAdmin");
fs.writeFileSync(p,s);
p='artifacts/omni-erp/src/components/footer.tsx';s=fs.readFileSync(p,'utf8');
s=s.replace('{ label: "Support", href: "#" }','{ label: "Support", href: "mailto:support@zorvanierp.in" }');fs.writeFileSync(p,s);
