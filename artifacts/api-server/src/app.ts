import path from "node:path";
import fs from "node:fs";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// API routes
app.use("/api", router);

// Serve frontend static files (built by omni-erp)
// __dirname = artifacts/api-server/dist/ → ../../omni-erp/dist/public
const frontendDist = path.resolve(__dirname, "..", "..", "omni-erp", "dist", "public");

if (fs.existsSync(frontendDist)) {
  app.get('/downloads/zorvanierp.apk', (_req, res, next) => {
    const apkPath = path.join(frontendDist, 'downloads', 'zorvanierp.apk');
    if (!fs.existsSync(apkPath)) { next(); return; }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="zorvanierp.apk"');
    res.sendFile(apkPath);
  });
  app.use(express.static(frontendDist));

  // SPA fallback — send index.html for any non-API route so React Router works
  // Express 5 / path-to-regexp v8: bare "*" is invalid, use regex instead
  app.get(/.*/, (_req, res) => {
    res.sendFile(path.join(frontendDist, "index.html"));
  });
} else {
  logger.warn({ frontendDist }, "Frontend dist not found — serving API only");
}

export default app;
