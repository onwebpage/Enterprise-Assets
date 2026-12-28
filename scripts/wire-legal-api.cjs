const fs=require('fs');
let p='artifacts/api-server/src/routes/index.ts',s=fs.readFileSync(p,'utf8');
s=s.replace('import healthRouter from "./health";','import healthRouter from "./health";\nimport legalRouter from "./legal";');
s=s.replace('router.use(healthRouter);','router.use(healthRouter);\nrouter.use("/legal", legalRouter);');fs.writeFileSync(p,s);
p='artifacts/api-server/src/routes/admin.ts';s=fs.readFileSync(p,'utf8');
s='import { policySlugs, readPolicyRevisions, publishPolicy, validPolicy } from "../lib/legal-policies";\n'+s;
const marker='export default router;';
s=s.replace(marker,`// Legal content is published as a new revision so earlier versions remain available.
router.get("/legal-policies", async (_req, res) => {
  try { res.json({ success: true, data: await readPolicyRevisions() }); }
  catch { res.status(503).json({ success: false, error: "Could not load policy revisions" }); }
});

router.post("/legal-policies/:slug", async (req: AdminRequest, res) => {
  const slug = req.params.slug;
  const document = req.body?.document;
  if (!policySlugs.has(slug) || !validPolicy(document)) {
    res.status(400).json({ success: false, error: "A valid policy and all required sections are required" });
    return;
  }
  try {
    const id = await publishPolicy(slug, document, req.admin!.username);
    res.status(201).json({ success: true, data: { id } });
  } catch {
    res.status(503).json({ success: false, error: "Could not publish the policy" });
  }
});

`+marker);
s=s.replace('SELECT * FROM admin_system_settings ORDER BY category, key', "SELECT * FROM admin_system_settings WHERE category <> 'legal_policy_revision' ORDER BY category, key");
s=s.replace('if (settings.some(s => !s ||', 'if (settings.some(s => !s || s.key?.startsWith("legalrev_") ||');
fs.writeFileSync(p,s);
