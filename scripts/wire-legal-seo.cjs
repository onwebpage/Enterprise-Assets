const fs=require('fs');
let p='artifacts/omni-erp/vite.config.ts',s=fs.readFileSync(p,'utf8');
s='import { legalPagesPlugin } from "./legal-pages-plugin";\n'+s;
s=s.replace('    react(),','    legalPagesPlugin(path.resolve(import.meta.dirname)),\n    react(),');
fs.writeFileSync(p,s);
p='artifacts/api-server/src/app.ts';s=fs.readFileSync(p,'utf8');
s='import { renderLegalHtml, type PolicyDocument } from "./lib/legal-html";\nimport { readPolicyRevisions } from "./lib/legal-policies";\n'+s;
const marker='  app.use(express.static(frontendDist));';
s=s.replace(marker,`  // Serve policy-specific metadata and readable HTML before the SPA fallback.
  app.get(/^\\/legal\\/([a-z0-9-]+)\\/?$/, async (req, res, next) => {
    try {
      const slug = req.params[0];
      const contentFile = path.join(frontendDist, "legal-documents.json");
      if (!fs.existsSync(contentFile)) { next(); return; }
      const documents = JSON.parse(fs.readFileSync(contentFile, "utf8")) as Record<string, PolicyDocument>;
      if (!Object.hasOwn(documents, slug)) { res.status(404).type("text").send("Policy not found"); return; }
      let policy = documents[slug];
      try { policy = (await readPolicyRevisions(slug))[0]?.document ?? policy; }
      catch { /* Keep the public default available if revisions cannot be loaded. */ }
      const template = fs.readFileSync(path.join(frontendDist, "index.html"), "utf8");
      res.type("html").send(renderLegalHtml(template, slug, policy));
    } catch (error) { next(error); }
  });
`+marker);
fs.writeFileSync(p,s);
