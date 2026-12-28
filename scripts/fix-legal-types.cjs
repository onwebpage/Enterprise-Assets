const fs=require('fs');
let p='artifacts/api-server/src/routes/admin.ts',s=fs.readFileSync(p,'utf8');
s=s.replace('  const slug = req.params.slug;\n  const document = req.body?.document;','  const slug = typeof req.params.slug === "string" ? req.params.slug : "";\n  const document = req.body?.document;');
s=s.replace('publishPolicy(slug, document, req.admin!.username)','publishPolicy(slug, { ...document, updated: new Date().toISOString().slice(0, 10) }, req.admin!.username)');
fs.writeFileSync(p,s);
