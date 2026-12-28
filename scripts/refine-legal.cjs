const fs=require('fs');
const p='artifacts/omni-erp/src/lib/legal-documents.json', d=JSON.parse(fs.readFileSync(p,'utf8'));
for(const doc of Object.values(d)) {
 doc.effective = doc.updated;
 doc.metaDescription = (doc.title + ' for ZorvanI ERP. ' + doc.summary).slice(0, 300);
}
d['legal-notice-contact'].sections[0].paragraphs = [
 'ZorvanI ERP is the enterprise software brand used for the website and related services. References to ZorvanI ERP in these policies mean the service provider identified in your accepted order form or invoice.',
 'The contracting entity, registered address and applicable tax details are provided in the relevant order form or invoice. For a copy or clarification of these details, contact legal@zorvanierp.in. Formal notices must follow the notice procedure in your agreement.'
];
d['privacy-policy'].sections[0].paragraphs[0] = 'This policy applies to the ZorvanI ERP website, applications, APIs, support channels and related services. A Customer is an organization that subscribes to the services. A User is an individual authorized by a Customer to access its account.';
d['service-level-agreement'].sections[0].paragraphs[0] = 'The public plan comparison reserves an SLA guarantee for Enterprise. Where an order form incorporates this SLA and does not specify a different target, the monthly availability target is 99.9% for the covered production application and documented APIs. Starter and Professional support response targets are separate from availability guarantees.';
d['service-level-agreement'].sections.push({heading:'6. Availability calculation',paragraphs:['Monthly availability is the number of minutes in the calendar month less eligible downtime, divided by the total minutes in that month, expressed as a percentage. Excluded events do not count as eligible downtime. The order form controls the measurement window and any credit schedule.']});
d['cookie-policy'].sections[1].paragraphs = ['The application may use browser storage for session continuity and preferences. The categories above describe possible uses; optional analytics or marketing technologies apply only where deployed and permitted.'];
d['cookie-policy'].sections[3].paragraphs = ['You can block or delete cookies and local storage through your browser settings. Blocking necessary storage may prevent account access or core application features from working. Where consent is required for optional technologies, it must be obtained before those technologies are used.'];
d['data-processing-agreement'].sections.push({heading:'8. Processing schedule',paragraphs:['Processing lasts for the subscription and any agreed return or deletion period. It includes hosting, organizing, retrieving and displaying records to provide the selected ERP modules. Depending on customer configuration, data may include contact details, employment records, transaction references and business communications relating to employees, customers, vendors and other authorized contacts.','The Customer determines the categories of data and individuals in its workspace. The order form and documented instructions govern additional processing requirements. Contact privacy@zorvanierp.in for processing details or to discuss contractual requirements.']});
d['data-processing-agreement'].sections[3].paragraphs = ['ZorvanI ERP maintains measures appropriate to the nature and risks of the processing. The Information Security Policy describes the service commitments and responsibilities. Customers may request further information about relevant processing arrangements through the privacy contact.'];
d['security-policy'].sections = d['information-security'].sections;
d['security-policy'].summary = d['information-security'].summary;
d['security-policy'].eyebrow = 'Information protection';
d['security-policy'].title = 'Security Policy';
for(const doc of Object.values(d)) {
 for(const sec of doc.sections) {
  sec.paragraphs = sec.paragraphs.map(p=>p.replaceAll('zorvanierp.example','zorvanierp.in'));
 }
}
fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n');
