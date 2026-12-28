import { Router } from "express";
import { policySlugs, readPolicyRevisions } from "../lib/legal-policies";

const router = Router();
router.get("/:slug", async (req, res) => {
  if (!policySlugs.has(req.params.slug)) { res.status(404).json({ error: "Policy not found" }); return; }
  try {
    const revisions = await readPolicyRevisions(req.params.slug);
    res.setHeader("Cache-Control", "no-store");
    res.json({ document: revisions[0]?.document ?? null });
  } catch {
    res.status(503).json({ error: "Policy revisions are temporarily unavailable" });
  }
});
export default router;
