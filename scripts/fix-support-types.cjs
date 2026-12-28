const fs=require('fs'),p='artifacts/api-server/src/routes/support-workspace.ts';
let s=fs.readFileSync(p,'utf8').replace('import type { PoolClient } from "pg";','type PoolClient = { query: (text: string, values?: unknown[]) => Promise<unknown> };');
fs.writeFileSync(p,s);
