const fs = require('fs'), vm = require('vm');
const path = 'artifacts/omni-erp/src/pages/legal.tsx';
const src = fs.readFileSync(path,'utf8');
let part = src.slice(src.indexOf('const EFFECTIVE_DATE'),src.indexOf('export function LegalPage'));
part = part.replace('const documents: Record<string, LegalDocument>', 'const documents');
const docs = vm.runInNewContext(part + ';documents');
for (const doc of Object.values(docs)) {
 doc.updated = '2026-12-28';
 const fix = s => s.replaceAll('zorvanierp.example','zorvanierp.in');
 doc.summary = fix(doc.summary);
 for (const sec of doc.sections) {
  sec.paragraphs = (sec.paragraphs || []).map(fix);
  if (sec.bullets) sec.bullets = sec.bullets.map(fix);
 }
}
fs.writeFileSync('artifacts/omni-erp/src/lib/legal-documents.json', JSON.stringify(docs,null,2)+'\n');

