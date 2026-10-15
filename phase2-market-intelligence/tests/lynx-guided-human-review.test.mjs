import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createOfflineHumanResearchDraft,prepareOfflineHumanResearchReport} from '../shared/offlineHumanResearchReview.js';
import {buildOfflineResearchWorkspace} from '../shared/offlineResearchWorkspace.js';
import {
 LYNX_REVIEW_ENTRY_VERSION,openLynxHumanReview,inspectLynxHumanReview,
 recordLynxHumanReview,removeLynxHumanReview,
} from '../shared/lynxGuidedHumanReview.js';

const file=new URL('../lynx-pilot/index.html',import.meta.url);
const html=readFileSync(file,'utf8');
const quality=JSON.parse(readFileSync(new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
const activity=JSON.parse(readFileSync(new URL('../examples/synthetic.human-research-activity.json',import.meta.url),'utf8'));
const script=id=>{
 const found=[...html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)].filter(x=>x[1]===id);
 assert.equal(found.length,1,'Expected one inline '+id);
 return found[0][2];
};
const core=script('lynx-source-core');
const pilot=script('lynx-pilot-app');
const guided=script('lynx-guided-app');
const review=script('lynx-human-review-app');
function runtime(extras={}){
 const env={URL,Blob,...extras};
 runInNewContext(core,env,{timeout:4000});
 runInNewContext(pilot,env,{timeout:2500});
 runInNewContext(guided,env,{timeout:2500});
 runInNewContext(review,env,{timeout:2500});
 return env;
}
const original=()=>({...createOfflineHumanResearchDraft(quality),reviews:activity.reviews});
const clone=x=>JSON.parse(JSON.stringify(x));
const plain=x=>JSON.parse(JSON.stringify(x));
const day='2026-10-14';
const citation=(n=1)=>({
 url:'https://publisher'+n+'.example.org/original/table-'+n,
 title:'Fictional primary source table number '+n,
 section:'Fictional section '+n,
 publisherLabel:'Fictional Publisher '+n,
 publishedOn:'2026-10-10',
});
function reviewForm(t,extra={}){
 return {
  taskId:t,outcome:'manual_deferred',checkedOn:day,
  notes:'A fictional operator deferred this research task without confirming the source claims.',
  limitations:'Original source identity, reuse rights, observed values and methodology remain unverified.',
  nextAction:'Locate the original documents and check measurement scope independently before any decision.',
  citations:[],...extra,
 };
}
test('10R accepts only original 10K/10M input, preserves source lineage and always blocks market claims',()=>{
 assert.equal(LYNX_REVIEW_ENTRY_VERSION,'chmi-lynx-local-human-review-v1');
 const d=openLynxHumanReview(quality);
 assert.equal(d.version,'chmi-offline-human-research-review-input-v1');
 assert.equal(d.reviews.length,0);
 const snapshot=inspectLynxHumanReview(d);
 assert.equal(snapshot.report.summary.operatorActivityLogged,0);
 assert.ok(snapshot.report.summary.stillAwaitingOperatorReview>0);
 assert.equal(snapshot.workspace.publisherByteAuthentication,false);
 assert.equal(snapshot.workspace.marketVerdict,'NOT_ESTABLISHED');
 assert.equal(snapshot.workspace.sourceAccessApproved,false);
 assert.equal(snapshot.workspace.sourceCollectionEnabled,false);
 assert.equal(snapshot.workspace.paidModelCalls,0);
 assert.equal(snapshot.workspace.d1ProductionWrites,0);
 const previous=openLynxHumanReview(original());
 assert.equal(previous.reviews.length,4);
 assert.equal(inspectLynxHumanReview(previous).report.summary.operatorActivityLogged,4);
 assert.deepEqual(previous,original());
 assert.throws(()=>openLynxHumanReview(snapshot.workspace),TypeError,
  '10N output is not a source-of-truth review input');
});
test('10R logs and replaces task-linked activity without marking any review verified',()=>{
 const d=openLynxHumanReview(quality),task=inspectLynxHumanReview(d).report.entries[0].taskId;
 const f=reviewForm(task);
 const updated=recordLynxHumanReview(d,f);
 assert.equal(d.reviews.length,0,'do not modify original');
 assert.equal(updated.reviews.length,1);
 assert.equal(updated.reviews[0].checkedAt,'2026-10-14T00:00:00Z');
 const p=inspectLynxHumanReview(updated);
 assert.equal(p.report.summary.operatorActivityLogged,1);
 assert.equal(p.report.summary.factuallyVerifiedTasks,0);
 assert.equal(p.workspace.summary.manualActivityLogged,1);
 assert.equal(p.workspace.summary.verifiedClaims,0);
 assert.equal(p.workspace.summary.sourceApprovals,0);
 assert.equal(p.workspace.marketDirectionEstablished,false);
 assert.equal(p.workspace.decisionReady,false);
 const replacement=recordLynxHumanReview(updated,{...f,
  notes:'A fictional operator deferred this issue a second time without reviewing the original publication.'});
 assert.equal(replacement.reviews.length,1,'same task does not duplicate');
 assert.match(replacement.reviews[0].notes,/second time/);
 assert.equal(updated.reviews.length,1,'previous session remains unchanged');
 assert.equal(inspectLynxHumanReview(replacement).workspace.summary.manualActivityLogged,1);
});
test('10R citation checks match accepted 10M outcome rules; pointed URLs are never fetched',()=>{
 const d=openLynxHumanReview(quality),task=inspectLynxHumanReview(d).report.entries[0].taskId;
 const base=reviewForm(task);
 const one=citation(1),two=citation(2),third=citation(3);
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_document_checked',citations:[]}),TypeError);
 const checked=recordLynxHumanReview(d,{...base,
  outcome:'manual_document_checked',citations:[one]});
 const info=inspectLynxHumanReview(checked);
 const reviewed=info.report.entries.find(x=>x.taskId===task).manualReview;
 assert.equal(reviewed.taskFactuallyResolved,false);
 assert.equal(reviewed.sourceIdentityVerified,false);
 assert.equal(reviewed.sourceApproved,false);
 assert.equal(reviewed.citations[0].urlFetched,false);
 assert.equal(reviewed.citations[0].sourceAuthenticated,false);
 assert.equal(reviewed.citations[0].contentVerified,false);
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_conflict_noted',citations:[one]}),TypeError);
 const conflict=recordLynxHumanReview(d,{...base,
  outcome:'manual_conflict_noted',citations:[one,two]});
 assert.equal(conflict.reviews[0].citations.length,2);
 assert.equal(inspectLynxHumanReview(conflict).workspace.marketVerdict,'NOT_ESTABLISHED');
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_conflict_noted',citations:[one,one]}),TypeError);
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_document_checked',citations:[one,two,third,citation(4)]}),TypeError);
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_deferred',citations:[one]}),TypeError);
 assert.throws(()=>recordLynxHumanReview(d,{...base,
  outcome:'manual_evidence_not_located',citations:[one]}),TypeError);
});
test('10R strictly rejects forged flags, unknown tasks, stale dates, bad URL parameters, and unbounded notes',()=>{
 const d=openLynxHumanReview(quality),task=inspectLynxHumanReview(d).report.entries[0].taskId;
 const base=reviewForm(task);
 const modifications=[
  x=>{x.taskId='gap_forged_verified_1';},
  x=>{x.outcome='approved';},
  x=>{x.checkedOn='2099-10-15';},
  x=>{x.checkedOn='2026-02-30';},
  x=>{x.checkedOn='2025-01-01';},
  x=>{x.notes='tiny';},
  x=>{x.notes='a'.repeat(501);},
  x=>{x.limitations='tiny';},
  x=>{x.nextAction='tiny';},
  x=>{x.originalDocumentAuthenticated=true;},
  x=>{x.citations={url:'https://fake.example.org'};},
 ];
 for(const change of modifications){
  const f=clone(base);change(f);
  assert.throws(()=>recordLynxHumanReview(d,f),TypeError,String(change));
 }
 const attacks=[
  x=>{x.url='http://publisher1.example.org/original/table-1';},
  x=>{x.url='https://publisher1.example.org/original/table-1?token=secret';},
  x=>{x.url='https://publisher1.example.org/original/table-1#anchor';},
  x=>{x.url='https://user:pass@publisher1.example.org/original/table-1';},
  x=>{x.publisherLabel='Unverified <script>alert(1)</script>';},
  x=>{x.publishedOn='2027-01-01';},
  x=>{x.sourceAuthenticated=true;},
 ];
 for(const mutate of attacks){
  const c=citation(1);mutate(c);
  assert.throws(()=>recordLynxHumanReview(d,{...base,
   outcome:'manual_document_checked',citations:[c]}),TypeError,String(mutate));
 }
 assert.throws(()=>openLynxHumanReview({...d,sourceApproved:true}),TypeError);
 const forged=clone(d);forged.evidence.brief.publisherRightsApproved=true;
 assert.throws(()=>openLynxHumanReview(forged),TypeError);
});
test('10R remove only a logged task, restoring pending state without losing others',()=>{
 let d=openLynxHumanReview(quality);
 const tasks=inspectLynxHumanReview(d).report.entries;
 d=recordLynxHumanReview(d,reviewForm(tasks[0].taskId));
 d=recordLynxHumanReview(d,reviewForm(tasks[1].taskId,{
  outcome:'manual_evidence_not_located',
 }));
 const prior=clone(d);
 const updated=removeLynxHumanReview(d,tasks[0].taskId);
 assert.deepEqual(d,prior);
 assert.equal(updated.reviews.length,1);
 assert.equal(updated.reviews[0].taskId,tasks[1].taskId);
 const reviewAfter=inspectLynxHumanReview(updated);
 assert.equal(reviewAfter.report.summary.operatorActivityLogged,1);
 assert.equal(reviewAfter.workspace.summary.untouchedResearchTasks,
  reviewAfter.workspace.tasks.length-1);
 assert.throws(()=>removeLynxHumanReview(updated,tasks[0].taskId),TypeError);
 assert.throws(()=>removeLynxHumanReview(updated,'invalid'),TypeError);
});
test('10R current browser source bundle stays in sync with Node report computations',()=>{
 const exe=fileURLToPath(new URL('../scripts/build-lynx-browser-core.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[exe,'--check'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const s=runtime();
 assert.equal(s.LynxOfflineCore.LYNX_REVIEW_ENTRY_VERSION,LYNX_REVIEW_ENTRY_VERSION);
 const node=openLynxHumanReview(quality);
 const browser=s.LynxOfflineCore.openLynxHumanReview(quality);
 assert.deepEqual(plain(browser),plain(node));
 const tid=inspectLynxHumanReview(node).report.entries[0].taskId;
 const n=recordLynxHumanReview(node,reviewForm(tid));
 const b=s.LynxOfflineCore.recordLynxHumanReview(browser,reviewForm(tid));
 assert.deepEqual(plain(b),plain(n));
 assert.deepEqual(plain(s.LynxOfflineCore.inspectLynxHumanReview(b).workspace),
  plain(buildOfflineResearchWorkspace(n)));
 assert.deepEqual(plain(s.LynxOfflineCore.inspectLynxHumanReview(b).report),
  plain(prepareOfflineHumanResearchReport(n)));
 assert.doesNotMatch(review,/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|eval|Function)\s*\(/);
 assert.doesNotMatch(review,/\.innerHTML\s*=|\.outerHTML\s*=/);
 assert.match(html,/Human research activity/);
 assert.match(html,/Use current offline research evidence/);
 assert.match(html,/Download local 10M JSON/);
 assert.match(html,/not independent proof/);
 assert.match(html,/connect-src 'none'/);
 assert.doesNotMatch(html,/<(?:iframe|img|form|link)\b/gi);
 assert.doesNotMatch(html,/\b(?:https?:\/\/|wss?:\/\/)/gi);
});
function fakeBrowser(){
 class Node{
  constructor(tag='div'){
   this.tagName=tag.toUpperCase();this.children=[];this.listeners=new Map();
   this.attributes=new Map();this.dataset={};this.hidden=false;
   this.value='';this.type='';this.className='';this.textContent='';
   this.checked=false;this.disabled=false;this.download='';this.href='';
  }
  append(...args){this.children.push(...args);}
  appendChild(x){this.children.push(x);return x;}
  replaceChildren(...args){this.children=[...args];}
  get firstChild(){return this.children[0]??null;}
  addEventListener(name,fn){
   if(!this.listeners.has(name))this.listeners.set(name,[]);
   this.listeners.get(name).push(fn);
  }
  setAttribute(k,v){this.attributes.set(k,String(v));}
  removeAttribute(k){this.attributes.delete(k);}
  getAttribute(k){return this.attributes.get(k)??null;}
  async dispatch(kind,arg={}){
   const funcs=this.listeners.get(kind);
   if(!funcs||!funcs.length)throw new Error('Missing '+kind+' event');
   for(const f of funcs)await f({target:this,...arg});
  }
  click(){this.clicked=true;events.downloads.push({href:this.href,filename:this.download});}
  remove(){this.removed=true;}
 }
 const events={downloads:[]},map=new Map();
 const pages=['overview','compose','queue','reviews','gates'];
 const nav=pages.map(name=>{const b=new Node('button');b.dataset.target=name;b.className='nav';return b;});
 const sections=pages.map(name=>{const b=new Node('section');b.dataset.section=name;return b;});
 const doc={
  body:new Node('body'),
  getElementById(id){if(!map.has(id))map.set(id,new Node());return map.get(id);},
  createElement(name){return new Node(name);},
  querySelectorAll(sel){
   if(sel==='.nav')return nav;
   if(sel==='[data-section]')return sections;
   throw new Error('Unexpected selector '+sel);
  },
 };
 doc.getElementById('review-form').hidden=true;
 doc.getElementById('entry-panel').hidden=true;
 return {doc,events,map};
}
function start(rt,browser){
 rt.LynxPilot.boot(browser.doc);
 rt.LynxGuidedEntry.boot(browser.doc);
 rt.LynxHumanReviewSession=rt.LynxHumanReview.boot(browser.doc);
 const el=id=>browser.doc.getElementById(id);
 return {el,review:rt.LynxHumanReviewSession};
}
async function pickOriginal(browser,raw,fileName){
 const serialized=JSON.stringify(raw);
 const file={
  name:fileName,size:serialized.length,
  text:async()=>serialized,
 };
 await browser.doc.getElementById('report-file').dispatch('change',{
  target:{files:[file],value:''},
 });
}
function fillReviewFields(el){
 el('review-notes').value='A fictional human deferred the manual task while source documents and claims remained unverified.';
 el('review-limitations').value='The original publisher identity, independent facts, use permissions and methodology are not confirmed.';
 el('review-next').value='Inspect the attributed source document manually and record the actual section and data limitations.';
}
test('10R browser loads original 10K, logs/removes activity, updates view and never verifies facts',async()=>{
 const rt=runtime(),b=fakeBrowser(),{el,review:ctrl}=start(rt,b);
 await pickOriginal(b,quality,'fixture.operator-evidence-quality.json');
 assert.match(el('origin').textContent,/UNVERIFIED LOCAL REPORT/);
 await el('review-bind').dispatch('click');
 assert.ok(ctrl.getInput());
 assert.equal(ctrl.getInput().reviews.length,0);
 assert.equal(el('review-form').hidden,false);
 assert.ok(el('review-task').children.length>0);
 fillReviewFields(el);
 el('review-outcome').value='manual_deferred';
 await el('review-save').dispatch('click');
 assert.equal(ctrl.getInput().reviews.length,1);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.manualActivityLogged,1);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.verifiedClaims,0);
 assert.equal(rt.LynxPilotSession.currentWorkspace().publisherDownloadsExecuted,0);
 assert.match(el('review-status').textContent,/Manual activity recorded locally/);
 const id=ctrl.getInput().reviews[0].taskId;
 el('review-task').value=id;
 await el('review-remove').dispatch('click');
 assert.equal(ctrl.getInput().reviews.length,0);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.manualActivityLogged,0);
 assert.match(el('review-status').textContent,/again awaiting review/);
});
test('10R browser rejects fake inspected activity without citations and preserves previous view',async()=>{
 const rt=runtime(),b=fakeBrowser(),{el,review:ctrl}=start(rt,b);
 await pickOriginal(b,quality,'fixture.operator-evidence-quality.json');
 await el('review-bind').dispatch('click');
 fillReviewFields(el);
 el('review-outcome').value='manual_document_checked';
 await el('review-save').dispatch('click');
 assert.equal(ctrl.getInput().reviews.length,0);
 assert.match(el('review-status').textContent,/Review not recorded/);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.manualActivityLogged,0);
 el('review-c1-url').value='https://council.example.org/reports/source-table';
 el('review-c1-title').value='Fictional primary source document';
 el('review-c1-publisher').value='Fictional Industry Council';
 el('review-c1-section').value='Fictional table 2';
 await el('review-save').dispatch('click');
 assert.equal(ctrl.getInput().reviews.length,1);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.verifiedClaims,0);
 assert.equal(rt.LynxPilotSession.currentWorkspace().sourceAccessApproved,false);
});
test('10R browser detects stale case after source switch and refuses to attach old reviews',async()=>{
 const rt=runtime(),b=fakeBrowser(),{el,review:ctrl}=start(rt,b);
 await pickOriginal(b,quality,'first.operator-evidence-quality.json');
 await el('review-bind').dispatch('click');
 const before=clone(ctrl.getInput());
 const changed=clone(quality);
 changed.brief.research.market='Different fictional industrial sector';
 await pickOriginal(b,changed,'second.operator-evidence-quality.json');
 fillReviewFields(el);
 await el('review-save').dispatch('click');
 assert.match(el('review-status').textContent,/Evidence or review state changed/);
 assert.deepEqual(plain(ctrl.getInput()),before);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.manualActivityLogged,0);
 await el('review-bind').dispatch('click');
 assert.equal(ctrl.getInput().evidence.brief.research.market,'Different fictional industrial sector');
});
test('10R imported 10M retains preexisting activity and restores details by task ID',async()=>{
 const rt=runtime(),b=fakeBrowser(),{el,review:ctrl}=start(rt,b);
 const raw=original();
 await pickOriginal(b,raw,'fixture.operator-human-review.json');
 await el('review-bind').dispatch('click');
 assert.equal(ctrl.getInput().reviews.length,4);
 assert.equal(rt.LynxPilotSession.currentWorkspace().summary.manualActivityLogged,4);
 const reviewed=raw.reviews[0];
 el('review-task').value=reviewed.taskId;
 await el('review-task').dispatch('change');
 assert.equal(el('review-outcome').value,reviewed.outcome);
 assert.equal(el('review-notes').value,reviewed.notes);
 assert.equal(el('review-c1-url').value,reviewed.citations[0].url);
 assert.equal(el('review-c2-url').value,reviewed.citations[1].url);
 assert.equal(rt.LynxPilotSession.currentWorkspace().marketVerdict,'NOT_ESTABLISHED');
});
test('10R browser download is explicit, bounded, local, and reset clears transient activity',async()=>{
 const events=[],Url=class extends URL{};
 Url.createObjectURL=blob=>{events.push(['create',blob.size]);return 'blob:lynx-human-review';};
 Url.revokeObjectURL=url=>{events.push(['revoke',url]);};
 const rt=runtime({URL:Url}),b=fakeBrowser(),{el,review:ctrl}=start(rt,b);
 await pickOriginal(b,quality,'fixture.operator-evidence-quality.json');
 await el('review-bind').dispatch('click');
 fillReviewFields(el);
 await el('review-save').dispatch('click');
 await el('review-export').dispatch('click');
 assert.equal(b.events.downloads.length,1);
 assert.equal(b.events.downloads[0].filename,'fictional.operator-human-review.json');
 assert.deepEqual(events.map(x=>x[0]),['create','revoke']);
 assert.match(el('review-status').textContent,/download requested by you/);
 await el('reset').dispatch('click');
 assert.equal(ctrl.getInput(),null);
 assert.equal(el('review-form').hidden,true);
 assert.equal(rt.LynxPilotSession.currentSource(),'demo');
 assert.equal(rt.LynxPilotSession.currentWorkspace().marketVerdict,'NOT_ESTABLISHED');
});
