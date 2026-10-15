import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildOfflineResearchWorkspace} from '../shared/offlineResearchWorkspace.js';
import {createOfflineHumanResearchDraft} from '../shared/offlineHumanResearchReview.js';
import {
 GUIDED_ENTRY_VERSION,GUIDED_ENTRY_MAX_SOURCES,
 createGuidedEvidenceCase,addGuidedEvidenceNote,
 removeGuidedEvidenceNote,inspectGuidedEvidenceCase,
} from '../shared/lynxGuidedEvidence.js';

const HTML=new URL('../lynx-pilot/index.html',import.meta.url);
const html=readFileSync(HTML,'utf8');
const section=(id)=>{
 const matches=[...html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)];
 const matching=matches.filter(v=>v[1]===id);
 assert.equal(matching.length,1,'Expected one '+id+' embedded script');
 return matching[0][2];
};
const coreScript=section('lynx-source-core');
const pilotScript=section('lynx-pilot-app');
const guidedScript=section('lynx-guided-app');
function sandboxed(extra={}){
 const root={URL,...extra};
 runInNewContext(coreScript,root,{timeout:4000});
 runInNewContext(pilotScript,root,{timeout:3000});
 runInNewContext(guidedScript,root,{timeout:3000});
 return root;
}
function formCase(overrides={}){
 return {origin:'fictional_demo',asOfDate:'2026-10-14',
  market:'Fictional precision manufacturing',region:'United States',
  question:'Are fictional industrial orders increasing or declining in this source sample?',
  lookbackDays:90,signalTypes:['demand','capacity','risk'],...overrides};
}
function formNote(overrides={}){
 return {publisher:'Fictional Industry Council',
  url:'https://council.example.org/research/entry-001',
  title:'Fictional order index',
  publishedOn:'2026-10-10',signalType:'demand',
  polarity:'supports',note:'This fictional claim is not publisher-verified and does not establish market growth.',
  rootGroup:'release_alpha',sourceRole:'primary_release',
  indicatorId:'order_index',unit:'index',geography:'US',
  referenceYear:'2026',naicsVintage:'',naicsCode:'',
  methodologyId:'observed_index',valueStatus:'reported',value:'105.1',
  ...overrides};
}
function second(overrides={}){
 return formNote({publisher:'Fictional Supplier Survey',
  url:'https://survey.example.org/research/entry-002',
  title:'Fictional survey index',
  rootGroup:'release_beta',sourceRole:'primary_release',
  polarity:'contradicts',value:'89.5',...overrides});
}

test('10Q creates zero-source research cases that show real 10N research gaps, never a market verdict',()=>{
 const x=createGuidedEvidenceCase(formCase()),w=inspectGuidedEvidenceCase(x);
 assert.equal(GUIDED_ENTRY_VERSION,'chmi-lynx-guided-offline-entry-v1');
 assert.equal(GUIDED_ENTRY_MAX_SOURCES,10);
 assert.equal(x.version,'chmi-offline-evidence-quality-input-v1');
 assert.equal(x.brief.origin,'fictional_demo');
 assert.equal(x.brief.asOf,'2026-10-14T23:59:59Z');
 assert.deepEqual(x.brief.cards,[]);
 assert.equal(x.annotations.length,0);
 assert.equal(w.summary.submittedSourceCards,0);
 assert.equal(w.signals.length,3);
 assert.equal(w.marketVerdict,'NOT_ESTABLISHED');
 assert.equal(w.sourceAccessApproved,false);
 assert.equal(w.sourceCollectionEnabled,false);
 assert.equal(w.paidModelCalls,0);
 assert.equal(w.publisherDownloadsExecuted,0);
 assert.ok(w.summary.researchTasksProposed>0);
});

test('10Q adds operator-only source observations with exact 10K schema and 10N computation',()=>{
 const original=createGuidedEvidenceCase(formCase());
 const draft=addGuidedEvidenceNote(original,formNote());
 assert.equal(original.brief.cards.length,0,'No mutation of original draft');
 assert.equal(draft.brief.cards.length,1);
 assert.equal(draft.brief.cards[0].sourceId,'source_test_entry_001');
 assert.equal(draft.brief.cards[0].capturedAt,draft.brief.asOf);
 assert.equal(draft.brief.cards[0].publishedAt,'2026-10-10T00:00:00Z');
 assert.equal(draft.annotations[0].rootDocumentId,'root_release_alpha');
 assert.equal(draft.annotations[0].value,'105.1');
 assert.equal(draft.annotations[0].valueStatus,'reported');
 const w=inspectGuidedEvidenceCase(draft);
 assert.equal(w.summary.submittedSourceCards,1);
 assert.equal(w.summary.verifiedClaims,0);
 assert.equal(w.independentlyVerifiedSources,0);
 assert.equal(w.productionReady,false);
 assert.equal(w.summary.manualActivityLogged,0);
 assert.deepEqual(w,buildOfflineResearchWorkspace(createOfflineHumanResearchDraft(draft)));
});

test('10Q conflicting independent roots are only a *potential* operator-label contradiction',()=>{
 let d=createGuidedEvidenceCase(formCase());
 d=addGuidedEvidenceNote(d,formNote());
 d=addGuidedEvidenceNote(d,second());
 const w=inspectGuidedEvidenceCase(d);
 const angle=w.signals.find(x=>x.signal==='demand');
 assert.equal(angle.potentialOperatorTaggedOpposition,true);
 assert.equal(angle.verifiedContradictions,0);
 assert.equal(angle.independentPublishersVerified,0);
 assert.equal(w.marketDirectionEstablished,false);
 assert.equal(w.decisionReady,false);
 assert.ok(w.tasks.some(t=>t.issueCode==='scope_matched_opposing_operator_tags'));
});

test('10Q reprinted documents collapse claimed root independence',()=>{
 let d=createGuidedEvidenceCase(formCase());
 d=addGuidedEvidenceNote(d,formNote());
 d=addGuidedEvidenceNote(d,second({rootGroup:'release_alpha',sourceRole:'secondary_report'}));
 const w=inspectGuidedEvidenceCase(d);
 assert.equal(w.summary.repeatedRootFamilies,1);
 assert.equal(w.signals.find(x=>x.signal==='demand').potentialOperatorTaggedOpposition,false);
 assert.ok(w.tasks.some(x=>x.issueCode==='republication_not_independent_confirmation'));
 assert.equal(w.summary.verifiedClaims,0);
});

test('10Q missing/suppressed values are null; qualifiers never become zero',()=>{
 let d=createGuidedEvidenceCase(formCase());
 d=addGuidedEvidenceNote(d,formNote({
  value:'',valueStatus:'suppressed',referenceYear:'2023',signalType:'capacity',
  publishedOn:'2026-10-10',rootGroup:'historical_release',
  naicsVintage:'2017',naicsCode:'336412',
 }));
 assert.equal(d.annotations[0].value,null);
 assert.equal(d.annotations[0].valueStatus,'suppressed');
 const w=inspectGuidedEvidenceCase(d);
 assert.ok(w.tasks.some(t=>t.issueCode==='missing_or_suppressed_must_not_be_zero'));
 assert.equal(w.marketDirectionEstablished,false);
 assert.throws(()=>addGuidedEvidenceNote(d,second({
  valueStatus:'missing',value:'0',
 })),TypeError);
});

test('10Q qualitative context has no numeric values or forced year',()=>{
 let d=createGuidedEvidenceCase(formCase());
 d=addGuidedEvidenceNote(d,formNote({
  signalType:'risk',unit:'qualitative',valueStatus:'not_applicable',
  referenceYear:'',value:'',publishedOn:'',polarity:'context_only',
 }));
 assert.equal(d.annotations[0].referenceYear,null);
 assert.equal(d.annotations[0].value,null);
 assert.equal(d.brief.cards[0].publishedAt,null);
 assert.ok(inspectGuidedEvidenceCase(d).tasks.some(t=>
  t.issueCode==='qualitative_tags_are_not_numeric_corroboration'));
 assert.throws(()=>addGuidedEvidenceNote(d,second({
  signalType:'risk',unit:'qualitative',referenceYear:'2026',
  value:'',valueStatus:'not_applicable',
 })),TypeError);
});

test('10Q manual operator mode allows no example.org trust and keeps published sources unverified',()=>{
 const spec=formCase({origin:'operator_supplied'});
 let d=createGuidedEvidenceCase(spec);
 assert.throws(()=>addGuidedEvidenceNote(d,formNote()),TypeError);
 d=addGuidedEvidenceNote(d,formNote({
  url:'https://industrydata.org/releases/order-index',
  publisher:'Example Unverified Industry Council',
 }));
 assert.equal(d.brief.cards[0].sourceId,'source_manual_entry_001');
 assert.equal(inspectGuidedEvidenceCase(d).origin,'operator_supplied');
 assert.equal(inspectGuidedEvidenceCase(d).publisherByteAuthentication,false);
 assert.equal(inspectGuidedEvidenceCase(d).sourceAccessApproved,false);
});

test('10Q source list supports deterministic removal and replacement without losing other cards',()=>{
 let d=createGuidedEvidenceCase(formCase());
 d=addGuidedEvidenceNote(d,formNote());
 d=addGuidedEvidenceNote(d,second());
 const before=d;
 d=removeGuidedEvidenceNote(d,d.brief.cards[0].sourceId);
 assert.equal(before.brief.cards.length,2);
 assert.equal(d.brief.cards.length,1);
 assert.equal(d.brief.cards[0].sourceId,'source_test_entry_002');
 const rebuilt=addGuidedEvidenceNote(d,formNote({url:'https://council.example.org/research/replacement'}));
 assert.deepEqual(rebuilt.brief.cards.map(c=>c.sourceId),
  ['source_test_entry_002','source_test_entry_001']);
 assert.equal(inspectGuidedEvidenceCase(rebuilt).summary.submittedSourceCards,2);
 assert.throws(()=>removeGuidedEvidenceNote(rebuilt,'source_test_nonexistent'),TypeError);
});

test('10Q rejects unknown fields, future/invalid dates, unsafe URLs, NAICS mismatch, huge inputs and forged permissions',()=>{
 const failures=[
  x=>{x.origin='search_discovered';},
  x=>{x.asOfDate='2099-01-01';},
  x=>{x.asOfDate='2026-02-30';},
  x=>{x.lookbackDays=0;},
  x=>{x.maxSources=999;},
  x=>{x.signalTypes=[];},
  x=>{x.signalTypes=['demand','demand'];},
  x=>{x.sourceCollectionEnabled=true;},
  x=>{x.question='short';},
 ];
 for(const change of failures){
  const x=formCase();change(x);
  assert.throws(()=>createGuidedEvidenceCase(x),TypeError,String(change));
 }
 const original=createGuidedEvidenceCase(formCase());
 const invalid=[
  x=>{x.url='http://council.example.org/research/entry';},
  x=>{x.url='https://attacker.example.com/reports/fake';},
  x=>{x.url='https://fake.example.org/reports?token=abc';},
  x=>{x.url='https://user:pass@council.example.org/report';},
  x=>{x.note='short';},
  x=>{x.indicatorId='INDEX XX';},
  x=>{x.rootGroup='x';},
  x=>{x.publishedOn='2026-10-20';},
  x=>{x.sourceRole='verified_primary';},
  x=>{x.valueStatus='verified';},
  x=>{x.unit='qualitative';},
  x=>{x.value='-3';},
  x=>{x.referenceYear='2027';},
  x=>{x.naicsVintage='2017';},
  x=>{x.naicsCode='336412';},
  x=>{x.independentlyVerified=true;},
  x=>{x.publisher='X'.repeat(161);},
 ];
 for(const change of invalid){
  const x=formNote();change(x);
  // Attack subdomain with example.com is blocked for fictional mode.
  assert.throws(()=>addGuidedEvidenceNote(original,x),TypeError,String(change));
 }
 const forged=structuredClone(original);
 forged.brief.sourceAccessApproved=true;
 assert.throws(()=>addGuidedEvidenceNote(forged,formNote()),TypeError);
});

test('10Q immutable core + HTML are in exact reproducible sync',()=>{
 const exe=fileURLToPath(new URL('../scripts/build-lynx-browser-core.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[exe,'--check'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/equals accepted pure ESM modules/);
 assert.match(html,/Build research/);
 assert.match(html,/Start local research case/);
 assert.match(html,/Add source note &amp; recompute gaps/);
 assert.match(html,/Save local JSON copy/);
 assert.match(html,/UNVERIFIED RESEARCH/);
 assert.match(html,/Content-Security-Policy/);
 assert.doesNotMatch(html,/<(?:iframe|img|link|form)\b/gi);
 assert.doesNotMatch(html,/\b(?:https?:\/\/|wss?:\/\/)/gi);
 assert.doesNotMatch(guidedScript,/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|eval|Function)\s*\(/);
 assert.doesNotMatch(guidedScript,/\.innerHTML\s*=|\.outerHTML\s*=/);
});

test('10Q accepted pure core returns the same report in Node and browser VM',()=>{
 const r=sandboxed(),api=r.LynxOfflineCore;
 assert.equal(api.GUIDED_ENTRY_VERSION,GUIDED_ENTRY_VERSION);
 const first=formCase(),note=formNote();
 const nodeDraft=addGuidedEvidenceNote(createGuidedEvidenceCase(first),note);
 const browserDraft=api.addGuidedEvidenceNote(api.createGuidedEvidenceCase(first),note);
 const simple=v=>JSON.parse(JSON.stringify(v));
 assert.deepEqual(simple(browserDraft),simple(nodeDraft));
 assert.deepEqual(simple(api.inspectGuidedEvidenceCase(browserDraft)),
  simple(inspectGuidedEvidenceCase(nodeDraft)));
 assert.equal(api.inspectGuidedEvidenceCase(browserDraft).marketVerdict,'NOT_ESTABLISHED');
});

function stubDocument(){
 class Node{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.listeners=new Map();
   this.attributes=new Map();this.dataset={};this.hidden=false;this.value='';this.className='';
   this.type='';this.textContent='';this.disabled=false;this.checked=false;this.download='';this.href='';}
  append(...nodes){this.children.push(...nodes);}
  appendChild(node){this.children.push(node);return node;}
  replaceChildren(...nodes){this.children=[...nodes];}
  get firstChild(){return this.children[0]??null;}
  addEventListener(kind,fn){
   if(!this.listeners.has(kind))this.listeners.set(kind,[]);
   this.listeners.get(kind).push(fn);
  }
  setAttribute(a,v){this.attributes.set(a,String(v));}
  removeAttribute(a){this.attributes.delete(a);}
  getAttribute(a){return this.attributes.get(a)??null;}
  async dispatch(type,arg={}){
   const callbacks=this.listeners.get(type);
   if(!callbacks||callbacks.length===0)throw Error('no '+type);
   for(const fn of callbacks)await fn({target:this,...arg});
  }
  remove(){this.removed=true;}
  click(){this.clicked=true;record.links.push({download:this.download,href:this.href});}
 }
 const record={links:[]};
 const names=['origin','timestamp','market-title','market-question','region','report-file',
  'reset','load-status','snapshot-note','stats','signals','top-actions','signal-filter',
  'priority-filter','activity-filter','search','queue-count','task-list','task-detail',
  'review-summary','review-list','blocker-list','case-market','case-region',
  'case-date','case-question','case-origin','case-lookback','case-create','case-status',
  'entry-panel','e-publisher','e-title','e-url','e-date','e-signal','e-polarity',
  'e-note','e-root','e-role','e-indicator','e-unit','e-geography',
  'e-year','e-status','e-value','e-vintage','e-code','e-method','e-add',
  'e-download','e-status-message','entry-count','entry-source-list',
  ...['demand','capacity','supply','cost','policy','technology','risk',
   'confidence_context'].map(x=>'case-signal-'+x)];
 const map=new Map(names.map(id=>[id,new Node()]));
 const pages=['overview','compose','queue','reviews','gates'];
 const nav=pages.map(p=>{const n=new Node('button');n.className='nav';n.dataset.target=p;return n;});
 const sections=pages.map(p=>{const n=new Node('section');n.dataset.section=p;return n;});
 const doc={
  body:new Node('body'),
  getElementById(k){return map.get(k)??null;},
  createElement(tag){return new Node(tag);},
  querySelectorAll(selector){
   if(selector==='.nav')return nav;
   if(selector==='[data-section]')return sections;
   throw Error('unexpected '+selector);
  },
 };
 return {doc,map,record,sections,nav};
}
function configureBrowserForm(d){
 const set=(k,v)=>d.map.get(k).value=v;
 set('case-market','Fictional aerospace tooling');
 set('case-region','United States');
 set('case-question','What additional primary measurements could support or contradict the fictional demand hypothesis?');
 set('case-date','2026-10-14');
 set('case-origin','fictional_demo');set('case-lookback','90');
 set('e-publisher','Fictional Research Council');
 set('e-title','Fictional manufacturing index');
 set('e-note','This fictional index is claimed by an operator, but the source has not been independently verified.');
 set('e-date','2026-10-11');set('e-polarity','supports');
 set('e-root','release_alpha');set('e-role','primary_release');
 set('e-indicator','order_index');set('e-unit','index');
 set('e-geography','US');set('e-year','2026');set('e-status','reported');
 set('e-value','103.2');set('e-method','reported_index');
 set('e-vintage','');set('e-code','');
 d.map.get('case-signal-demand').checked=true;
 d.map.get('case-signal-capacity').checked=true;
 d.map.get('case-signal-risk').checked=true;
}
function bootForms(root,d){
 root.LynxPilot.boot(d.doc);
 const form=root.LynxGuidedEntry.boot(d.doc);
 configureBrowserForm(d);
 return form;
}

test('10Q clicking the actual browser form creates a local case, adds notes, and recomputes research tasks',async()=>{
 const r=sandboxed(),d=stubDocument(),form=bootForms(r,d);
 await d.map.get('case-create').dispatch('click');
 assert.ok(form.getDraft());
 assert.equal(form.getDraft().brief.cards.length,0);
 assert.equal(d.map.get('entry-panel').hidden,false);
 assert.match(d.map.get('origin').textContent,/LOCAL UNSAVED CASE/);
 assert.match(d.map.get('case-status').textContent,/case created/);
 assert.ok(d.map.get('task-list').children.length>0);
 assert.match(html,/Demo mode: 5 illustrative tasks/);
 assert.match(d.map.get('e-url').value,/council.example.org/);
 await d.map.get('e-add').dispatch('click');
 assert.equal(form.getDraft().brief.cards.length,1);
 assert.equal(d.map.get('entry-source-list').children.length,1);
 assert.equal(r.LynxPilotSession.currentWorkspace().summary.submittedSourceCards,1);
 assert.equal(r.LynxPilotSession.currentWorkspace().marketDirectionEstablished,false);
 assert.match(d.map.get('e-status-message').textContent,/Unverified note added locally/);
 const row=d.map.get('entry-source-list').children[0];
 await row.children[1].dispatch('click');
 assert.equal(form.getDraft().brief.cards.length,0);
 assert.equal(r.LynxPilotSession.currentWorkspace().summary.submittedSourceCards,0);
 await d.map.get('reset').dispatch('click');
 assert.equal(form.getDraft(),null);
 assert.match(d.map.get('origin').textContent,/FICTIONAL/);
});

test('10Q browser errors leave existing evidence intact and no fake approval appears',async()=>{
 const r=sandboxed(),d=stubDocument(),form=bootForms(r,d);
 await d.map.get('case-create').dispatch('click');
 await d.map.get('e-add').dispatch('click');
 const before=form.getDraft();
 d.map.get('e-url').value='http://unsafe.example.org/source';
 await d.map.get('e-add').dispatch('click');
 assert.deepEqual(form.getDraft(),before);
 assert.match(d.map.get('e-status-message').textContent,/Source note rejected/);
 assert.equal(r.LynxPilotSession.currentWorkspace().summary.submittedSourceCards,1);
 assert.equal(r.LynxPilotSession.currentWorkspace().sourceCollectionEnabled,false);
 // Attempt to restart cannot silently drop an existing observation.
 await d.map.get('case-create').dispatch('click');
 assert.match(d.map.get('case-status').textContent,/Current case contains source notes/);
 assert.equal(form.getDraft().brief.cards.length,1);
});

test('10Q browser controls clear withheld values and auto-switch qualitative notes',async()=>{
 const r=sandboxed(),d=stubDocument(),form=bootForms(r,d);
 await d.map.get('case-create').dispatch('click');
 d.map.get('e-status').value='suppressed';
 await d.map.get('e-status').dispatch('change');
 assert.equal(d.map.get('e-value').value,'');
 assert.equal(d.map.get('e-value').disabled,true);
 await d.map.get('e-add').dispatch('click');
 assert.equal(form.getDraft().annotations[0].value,null);
 d.map.get('e-unit').value='qualitative';
 d.map.get('e-signal').value='risk';
 await d.map.get('e-unit').dispatch('change');
 assert.equal(d.map.get('e-year').value,'');
 assert.equal(d.map.get('e-value').value,'');
 assert.equal(d.map.get('e-status').value,'not_applicable');
 await d.map.get('e-add').dispatch('click');
 assert.equal(form.getDraft().annotations[1].value,null);
 assert.equal(form.getDraft().annotations[1].unit,'qualitative');
});

test('10Q explicit local JSON save uses a download gesture, never the network',async()=>{
 const events=[],urlStub={createObjectURL(obj){
  events.push(['create',obj.size]);return 'blob:lynx-local-only';
 },revokeObjectURL(uri){events.push(['revoke',uri]);}};
 const r=sandboxed({URL:urlStub,Blob}),d=stubDocument(),form=bootForms(r,d);
 await d.map.get('case-create').dispatch('click');
 await d.map.get('e-download').dispatch('click');
 assert.equal(d.record.links.length,1);
 assert.equal(d.record.links[0].download,'fictional.operator-evidence-quality.json');
 assert.deepEqual(events.map(x=>x[0]),['create','revoke']);
 assert.match(d.map.get('e-status-message').textContent,/download requested by you/);
 assert.equal(form.getDraft().brief.cards.length,0);
 assert.equal(r.LynxPilotSession.currentWorkspace().publisherDownloadsExecuted,0);
});
