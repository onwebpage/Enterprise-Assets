export type PolicySection = { heading: string; paragraphs: string[]; bullets?: string[] };
export type PolicyDocument = {
  title: string; eyebrow: string; summary: string; updated: string;
  effective?: string; metaDescription?: string; sections: PolicySection[];
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
}

export function renderLegalHtml(template: string, slug: string, policy: PolicyDocument): string {
  const title = escapeHtml(policy.title + " | ZorvanI ERP");
  const description = escapeHtml(policy.metaDescription || policy.summary);
  const url = "https://zorvanierp.in/legal/" + encodeURIComponent(slug);
  const article = '<main style="max-width:850px;margin:4rem auto;padding:1rem;font-family:system-ui;color:#e2e8f0;background:#070b19">' +
    '<nav><a href="/">ZorvanI ERP</a> / <a href="/legal">Legal &amp; Policies</a></nav>' +
    '<h1>' + escapeHtml(policy.title) + '</h1><p>' + escapeHtml(policy.summary) + '</p>' +
    '<p>Effective ' + escapeHtml(policy.effective || policy.updated) + ' · Last updated ' + escapeHtml(policy.updated) + '</p>' +
    policy.sections.map(section => '<section><h2>' + escapeHtml(section.heading) + '</h2>' +
      section.paragraphs.map(p => '<p>' + escapeHtml(p) + '</p>').join("") +
      (section.bullets?.length ? '<ul>' + section.bullets.map(p => '<li>' + escapeHtml(p) + '</li>').join("") + '</ul>' : "") + '</section>'
    ).join("") + '<p>ZorvanI ERP · <a href="mailto:legal@zorvanierp.in">legal@zorvanierp.in</a></p></main>';
  return template
    .replace(/<title>[\s\S]*?<\/title>/i, '<title>' + title + '</title>')
    .replace(/<meta\s+[^>]*(?:name="description"|property="og:description"|name="twitter:description")[^>]*>/gi, tag => tag.replace(/content="[^"]*"/i, 'content="' + description + '"'))
    .replace(/<meta\s+[^>]*(?:property="og:title"|name="twitter:title")[^>]*>/gi, tag => tag.replace(/content="[^"]*"/i, 'content="' + title + '"'))
    .replace(/<link\s+rel="canonical"[^>]*>/gi, "")
    .replace("</head>", '<link rel="canonical" href="' + url + '" /><meta property="og:url" content="' + url + '" /></head>')
    .replace(/<div id="root"\s*>\s*<\/div>/, '<div id="root">' + article + '</div>');
}
