// Local-only readout. All dynamic text is HTML-escaped and source URLs must
// already have passed clientIntelligence.js public HTTPS validation.
function esc(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[ch]);
}
function chip(label, kind='neutral') {
  return '<span class="chip ' + esc(kind) + '">' + esc(label) + '</span>';
}
function bullet(items) {
  return '<ul>' + items.map(x=>'<li>'+esc(x)+'</li>').join('') + '</ul>';
}
function phrase(value) {
  return String(value).replace(/_/g,' ').replace(/\b[a-z]/g, c=>c.toUpperCase());
}
function link(url, label) {
  return '<a href="' + esc(url) + '" rel="noopener noreferrer" target="_blank">' +
    esc(label) + ' ↗</a>';
}
function card(s,index) {
  const tier = s.researchPriority === 'investigate_first' ? 'good' :
    s.researchPriority === 'hold' ? 'warn' : 'neutral';
  return [
    '<article class="candidate">',
    '<div class="candidate-head"><div><div class="eyebrow">RESEARCH LEAD ' + (index+1) +
      ' · ' + esc(s.industry.replace(/_/g,' ')) + '</div><h3>' + esc(s.company) + '</h3></div>',
    chip(phrase(s.researchPriority),tier), '</div>',
    '<div class="meta">Publisher announcement · ' + esc(s.publishedAt) +
      ' · ' + esc(s.publisher) + ' · ' + esc(s.daysOld) + ' days before assessment</div>',
    '<p><strong>Documented announcement:</strong> ' + esc(s.announcement) + '</p>',
    '<p><strong>Analyst hypothesis (not a sourced requirement):</strong> ' +
      esc(s.hypothesis) + '</p>',
    '<div class="inline-chips">' + chip(phrase(s.technicalFit),
      s.technicalFit==='technical_mismatch'?'warn':'neutral') +
      chip(phrase(s.freshness)) +
      chip('QBO: NOT CONFIRMED','warn') + '</div>',
    '<details><summary>Fit assessment and due diligence</summary>',
    '<div class="detail-grid"><div><h4>Requirement status</h4>',
    '<p>Material: ' + esc(phrase(s.buyerRequirement.material)) +
      '<br>Process: ' + esc(phrase(s.buyerRequirement.process)) +
      '<br>Direct buyer confirmation: ' +
      (s.buyerRequirement.directlyConfirmed?'Provided, still unqualified':'No') + '</p></div>',
    '<div><h4>Research questions</h4>' + bullet(s.discoveryQuestions) + '</div></div>',
    (s.blocks.length?'<h4>Technical blockers</h4>'+bullet(s.blocks):'') +
      '<h4>Evidence limitations</h4>'+bullet(s.caveats),
    '<p><strong>Campaign status:</strong> ' + esc(phrase(s.campaignAssessment)) + '</p>',
    s.matchingCampaigns.length ? '<p>Possible metadata overlap (not a recommendation): ' +
       s.matchingCampaigns.map(c=>esc(c.name)).join(', ')+'</p>' : '',
    '<p class="small"><strong>Provisional SDR question:</strong> '+
      esc(s.sdrConversationQuestion)+'</p>',
    '</details>',
    '<div class="source">' + link(s.sourceUrl,'View original publisher announcement') + '</div>',
    '</article>'
  ].join('');
}
export function renderClientPilotHtml(report) {
  if (!report || report.version !== 'chuck-client-intelligence-pilot-v1' ||
    !Array.isArray(report.prospects)) throw new TypeError('Expected validated pilot report');
  const focus = report.gtmDirection;
  const c = report.client;
  const css = [
  ':root{color-scheme:light;font:15px/1.55 system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#eef1f4;color:#1c2831}',
  '*{box-sizing:border-box}body{margin:0}main{max-width:1120px;margin:auto;padding:36px 24px 80px}',
  'header{background:#12283a;color:white;padding:38px 24px;border-bottom:6px solid #45c6ad}header>div{max-width:1120px;margin:auto}',
  'h1{font-size:clamp(1.8rem,4vw,2.7rem);line-height:1.16;margin:8px 0}h2{font-size:1.35rem;margin:0 0 14px}h3{font-size:1.25rem;margin:5px 0}',
  'h4{font-size:0.94rem;margin:12px 0 6px}p{margin:11px 0}ul{padding-left:22px;margin:9px 0}li{margin-bottom:6px}',
  'a{color:#056c66;text-underline-offset:3px}a:hover{text-decoration-thickness:2px}',
  '.subtitle{color:#bcd3dc;max-width:790px}.eyebrow{font-size:.71rem;letter-spacing:.09em;font-weight:800;text-transform:uppercase;color:#4c7a8e}',
  'header .eyebrow{color:#77e0ca}.header-flag{display:inline-block;background:#30465a;color:#e9f8ee;border:1px solid #7295a1;padding:5px 12px;border-radius:999px;font-size:.77rem;font-weight:700}',
  '.notice{padding:14px 18px;border-left:4px solid #d2a142;background:#fff9e9;color:#644a13;margin-top:20px;border-radius:8px}',
  'section{margin-top:34px}.panel,.candidate{background:white;border:1px solid #dae3ea;border-radius:14px;box-shadow:0 3px 15px #1b344609;padding:21px 24px}',
  '.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:20px 0}',
  '.stat-number{font-size:2rem;font-weight:800;letter-spacing:-.05em}.stat-label{font-size:.8rem;color:#5d6d7b}',
  '.chips,.inline-chips{display:flex;gap:7px;flex-wrap:wrap;margin:12px 0}.chip{display:inline-flex;border:1px solid #d8e2e5;border-radius:999px;padding:3px 9px;background:#f3f6f7;color:#344957;font-size:.75rem;font-weight:650}',
  '.chip.good{background:#dcf6eb;border-color:#a5d9c1;color:#176c4c}.chip.warn{background:#fff1da;border-color:#f1ce91;color:#865b1b}',
  '.candidate{margin-bottom:17px}.candidate-head{display:flex;gap:12px;justify-content:space-between;align-items:start}.candidate .meta{color:#617482;font-size:.8rem;margin:0 0 16px}',
  '.detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.source{margin-top:18px;font-size:.83rem;border-top:1px solid #edf1f2;padding-top:12px}',
  'details{margin-top:14px;border:1px solid #e6ebef;border-radius:10px;padding:10px 14px;background:#f8fafb}',
  'summary{cursor:pointer;font-weight:700}summary:focus-visible{outline:2px solid #0c7e72}',
  '.small{font-size:.89rem;color:#394e5d}.muted{color:#5d6d7b}.underlined{border-bottom:1px solid #e0e6eb;padding-bottom:10px}',
  'footer{margin-top:36px;color:#6c7984;font-size:.8rem}',
  '@media(max-width:710px){main{padding:22px 14px 50px}header{padding:28px 14px}.grid2,.stats,.detail-grid{grid-template-columns:1fr}.panel,.candidate{padding:17px}.candidate-head{flex-direction:column}}',
  '@media print{header{color:black;background:white;border-bottom:2px solid black}.subtitle,header .eyebrow{color:#333}.panel,.candidate{box-shadow:none;break-inside:avoid}details{break-inside:avoid}}'
  ].join('');
  const counts = {
    leads:report.prospects.length,
    first:report.prospects.filter(s=>s.researchPriority==='investigate_first').length,
    qualified:report.prospects.filter(s=>s.qualifiedBusinessOpportunity).length
  };
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src &#39;none&#39;; script-src &#39;none&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">',
    '<title>CHUCK · '+esc(c.name)+' · Public-source intelligence pilot</title><style>'+css+'</style></head><body>',
    '<header><div><span class="header-flag">OFFLINE DEMONSTRATION · NOT QBO-QUALIFIED</span>',
    '<p class="eyebrow">CHUCK / Client Intelligence / Phase 2 evidence interface</p>',
    '<h1>'+esc(c.name)+'</h1>',
    '<p class="subtitle">Public market signals → manufacturer capability fit → research prioritization → provisional GTM and SDR research angles</p>',
    '</div></header><main>',
    '<div class="notice"><strong>Evidence boundary:</strong> The listed manufacturers announced business activity. No publisher announcement here establishes a need to buy aluminum castings from Bremer. No buyer intent, RFQ, QBO, or campaign outcome has been verified. Data was assembled manually and is not refreshed live.</div>',
    '<section><div class="stats">',
    '<div class="panel"><div class="stat-number">'+counts.leads+'</div><div class="stat-label">Sourced research leads</div></div>',
    '<div class="panel"><div class="stat-number">'+counts.first+'</div><div class="stat-label">Investigate-first hypotheses</div></div>',
    '<div class="panel"><div class="stat-number">'+counts.qualified+'</div><div class="stat-label">Qualified Business Opportunities</div></div>',
    '</div></section>',
    '<section><h2>01 · Manufacturing capability profile</h2><div class="panel grid2">',
    '<div><div class="eyebrow">Manufacturing footprint</div><h3>'+esc(c.manufacturingRegion)+'</h3>',
    '<p>Country: '+esc(c.manufacturingCountry)+'</p>',
    '<div class="eyebrow">Public capability references</div>',
    '<ul>'+c.publicSources.map((u,i)=>'<li>'+link(u,'Bremer source '+(i+1))+'</li>').join('')+'</ul>',
    '</div><div><div class="eyebrow">Available processes</div>',
    '<div class="chips">'+c.capabilities.map(x=>chip(phrase(x))).join('')+'</div>',
    '<div class="eyebrow">Documented material set</div><p>'+esc(c.materials.map(phrase).join(', '))+'</p>',
    '<div class="eyebrow">Unsupported / not demonstrated in input</div><p>'+esc(c.unsupportedServices.map(phrase).join(', ')||'None specified')+'</p>',
    '</div></div></section>',
    '<section><h2>02 · Current U.S. market observations</h2>',
    '<p class="muted">Order reflects rule-based research priority, not probability of purchase or market opportunity size.</p>',
    report.prospects.map(card).join(''),
    '</section>',
    '<section><h2>03 · Provisional GTM direction</h2><div class="panel">',
    chip(phrase(focus.status),focus.buyerSegment?'good':'warn'),
    '<p><strong>Research segment:</strong> '+esc(focus.buyerSegment||'Not selected')+'</p>',
    '<p>'+esc(focus.rationale)+'</p><p><strong>Next action:</strong> '+esc(focus.nextAction)+'</p>',
    '</div></section>',
    '<section><h2>04 · Jithin use cases</h2><div class="grid2">',
    '<div class="panel"><div class="eyebrow">Campaign selection</div><h3>Not yet substantiated</h3>',
    '<p>'+esc(phrase(report.campaignStatus))+'</p>',
    '<p class="small">An existing campaign can be compared only after authorized campaign names and target sectors are supplied. Industry overlap alone is not outcome evidence.</p></div>',
    '<div class="panel"><div class="eyebrow">SDR context</div><h3>Evidence-backed research prompts</h3>',
    '<p class="small">Each prospect card provides a publisher-linked event and a tentative question. Treat it as a hypothesis, not a sourcing claim or authorized outreach.</p></div>',
    '</div></section>',
    '<section><h2>05 · What this demo cannot establish</h2><div class="panel">',
    bullet(['No automatic browsing, scraping, live data collection, AI reasoning or production deployment.',
    'No RFQs, POs, NDA-protected meeting transcripts, confidential QBO histories, or buyer contact data.',
    'No verified casting specifications, buyer procurement intent, order volumes or supplier openings.',
    'Next step: validate applications with public technical evidence and approved human research before any client-facing recommendation.']),
    '</div></section>',
    '<footer>Snapshot date: '+esc(report.generatedFor)+
      ' · Generated entirely offline. Publisher information can change. CHUCK Phase 2 national intelligence engine remains separate and unfinished.</footer>',
    '</main></body></html>'
  ].join('');
  return html;
}
