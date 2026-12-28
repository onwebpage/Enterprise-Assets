import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { renderLegalHtml, type PolicyDocument } from "../api-server/src/lib/legal-html";

export function legalPagesPlugin(root: string): Plugin {
  const source = path.join(root, "src/lib/legal-documents.json");
  const getDocuments = () => JSON.parse(fs.readFileSync(source, "utf8")) as Record<string, PolicyDocument>;
  return {
    name: "zorvani-legal-pages",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const match = /^\/legal\/([a-z0-9-]+)\/?(?:\?|$)/.exec(req.url ?? "");
        if (!match || req.method !== "GET") return next();
        const policy = getDocuments()[match[1]];
        if (!policy) return next();
        try {
          const template = fs.readFileSync(path.join(root, "index.html"), "utf8");
          const html = await server.transformIndexHtml(req.url ?? "/", renderLegalHtml(template, match[1], policy));
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        } catch (error) { next(error as Error); }
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "legal-documents.json", source: fs.readFileSync(source) });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/legal\/([a-z0-9-]+)\/?(?:\?|$)/.exec(req.url ?? "");
        if (!match || req.method !== "GET") return next();
        const policy = getDocuments()[match[1]];
        if (!policy) return next();
        const template = fs.readFileSync(path.join(root, "dist/public/index.html"), "utf8");
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(renderLegalHtml(template, match[1], policy));
      });
    },
  };
}
