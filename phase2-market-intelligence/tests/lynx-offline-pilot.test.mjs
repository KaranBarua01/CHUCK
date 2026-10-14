import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {buildOfflineResearchWorkspace} from '../shared/offlineResearchWorkspace.js';
import {createOfflineHumanResearchDraft} from '../shared/offlineHumanResearchReview.js';

const HTML=new URL('../lynx-pilot/index.html',import.meta.url);
const QUALITY=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const NOTES=new URL('../examples/synthetic.human-research-activity.json',import.meta.url);
const markup=readFileSync(HTML,'utf8');
const tag=markup.match(/<script id="lynx-pilot-app">([\s\S]*?)<\/script>/);
if(!tag)throw new Error('Expected the one inline browser app');
const script=tag[1];
function api(){
 const sandbox={};
 runInNewContext(script,sandbox,{timeout:2000});
 return sandbox.LynxPilot;
}
function source(){
 const e=JSON.parse(readFileSync(QUALITY,'utf8'));
 const n=JSON.parse(readFileSync(NOTES,'utf8')).reviews;
 return {...createOfflineHumanResearchDraft(e),reviews:n};
}
function sample(){return buildOfflineResearchWorkspace(source());}
function browserDocument(){
 class Node{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.listeners=new Map();
   this.attributes=new Map();this.dataset={};this.hidden=false;this.value='';
   this.textContent='';this.className='';this.type='';}
  append(...nodes){this.children.push(...nodes);}
  appendChild(node){this.children.push(node);return node;}
  replaceChildren(...nodes){this.children=[...nodes];}
  get firstChild(){return this.children[0]??null;}
  addEventListener(event,fn){this.listeners.set(event,fn);}
  setAttribute(name,value){this.attributes.set(name,String(value));}
  removeAttribute(name){this.attributes.delete(name);}
  getAttribute(name){return this.attributes.get(name)??null;}
  async dispatch(name,arg={}){
   const fn=this.listeners.get(name);
   if(!fn)throw new Error('No registered '+name+' listener on '+this.tagName);
   return await fn({target:this,...arg});
  }
 }
 const ids=['origin','timestamp','market-title','market-question','region','report-file',
  'reset','load-status','snapshot-note','stats','signals','top-actions','signal-filter',
  'priority-filter','activity-filter','search','queue-count','task-list','task-detail',
  'review-summary','review-list','blocker-list'];
 const map=new Map(ids.map(name=>[name,new Node()]));
 const nav=['overview','queue','reviews','gates'].map(name=>{
  const b=new Node('button');b.className='nav';b.dataset.target=name;return b;});
 const sections=['overview','queue','reviews','gates'].map(name=>{
  const node=new Node('section');node.dataset.section=name;return node;});
 return {doc:{
  getElementById(name){return map.get(name)??null;},
  createElement(tag){return new Node(tag);},
  querySelectorAll(selector){
   if(selector==='.nav')return nav;
   if(selector==='[data-section]')return sections;
   throw new Error('Unexpected selector '+selector);
  },
 },map,nav,sections};
}

test('10O repository pilot is standalone HTML, not the existing connected operations dashboard',()=>{
 assert.match(markup,/<!doctype html>/i);
 assert.match(markup,/LYNX \| Offline Market Intelligence Pilot/);
 assert.match(markup,/BUILD_10O/);
 assert.match(markup,/Open local BUILD_10N JSON/);
 assert.match(markup,/FICTIONAL UI DEMONSTRATION/);
 assert.match(markup,/No Cloudflare account/);
 assert.match(markup,/Content-Security-Policy/);
 assert.match(markup,/connect-src 'none'/);
 assert.match(markup,/form-action 'none'/);
 assert.match(markup,/worker-src 'none'/);
 assert.doesNotMatch(markup,/<script(?! id="lynx-pilot-app")/gi);
 assert.doesNotMatch(markup,/<(?:iframe|img|link|form|a)\b/gi);
 assert.doesNotMatch(markup,/\b(?:https?:\/\/|wss?:\/\/)/gi);
 assert.doesNotMatch(script,/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|eval|Function)\s*\(/);
 assert.doesNotMatch(script,/\.innerHTML\s*=|\.outerHTML\s*=/);
 assert.doesNotMatch(script,/\b(?:location|window\.open|navigator)\b/);
});

test('10O fictional demo is explicitly an illustrative five-task UI sample',()=>{
 const p=api();
 assert.ok(p);
 const data=p.buildDemo();
 assert.equal(data.mode,'lynx-fictional-ui-sample-v1');
 assert.equal(data.origin,'fictional_demo');
 assert.equal(data.tasks.length,5);
 assert.equal(data.summary.submittedSourceCards,6);
 assert.equal(data.summary.declaredOriginalRoots,5);
 assert.equal(data.summary.repeatedRootFamilies,1);
 assert.equal(data.summary.missingOrSuppressedValues,1);
 assert.equal(data.summary.manualActivityLogged,4);
 assert.equal(data.summary.untouchedResearchTasks,1);
 assert.equal(data.marketVerdict,'NOT_ESTABLISHED');
 assert.ok(data.tasks.every(t=>t.factualVerificationEstablished===false&&
  t.rightsApproved===false&&t.readyForMarketConclusion===false));
 assert.throws(()=>p.validateReport(data),{name:'TypeError'});
});

test('10O accepts a genuine, validated BUILD_10N offline report with 10K/10L/10M lineage',()=>{
 const p=api(),s=sample();
 const out=p.validateReport(s);
 assert.equal(out.summary.submittedSourceCards,6);
 assert.equal(out.summary.repeatedRootFamilies,1);
 assert.equal(out.summary.manualActivityLogged,4);
 assert.equal(out.summary.verifiedClaims,0);
 assert.equal(out.sourceCollectionEnabled,false);
 assert.ok(out.tasks.length>4);
 assert.ok(out.signals.find(x=>x.signal==='demand'));
});

test('10O imported reports cannot claim approvals, publisher network activity or a market decision',()=>{
 const p=api(),base=sample();
 const bad=[
  x=>{x.marketVerdict='GROWTH_CONFIRMED';},
  x=>{x.marketDirectionEstablished=true;},
  x=>{x.independentlyVerifiedSources=1;},
  x=>{x.sourceAccessApproved=true;},
  x=>{x.sourceCollectionEnabled=true;},
  x=>{x.paidModelCalls=1;},
  x=>{x.publisherDownloadsExecuted=1;},
  x=>{x.d1ProductionWrites=1;},
  x=>{x.productionReady=true;},
  x=>{x.summary.verifiedClaims=1;},
  x=>{x.summary.sourceApprovals=1;},
  x=>{x.summary.researchTasksDisplayed=99;},
  x=>{x.summary.manualActivityLogged=99;},
  x=>{x.tasks[0].factualVerificationEstablished=true;},
  x=>{x.tasks[0].rightsApproved=true;},
  x=>{x.tasks[0].state='SOURCE_VERIFIED';},
  x=>{x.tasks[0].priority='P3';},
  x=>{x.tasks[0].activityOutcome='approved';},
  x=>{x.tasks[0].declaredSources.push({sourceId:'source_forged',publisherLabel:'Approved',verified:true});},
  x=>{x.signals[0].verifiedContradictions=1;},
  x=>{x.signals[0].readyForMarketConclusion=true;},
  x=>{x.blockers=['removed'];x.blockers.push('x'.repeat(210));},
 ];
 for(const edit of bad){
  const copy=structuredClone(base);
  edit(copy);
  assert.throws(()=>p.validateReport(copy),{name:'TypeError'},String(edit));
 }
 assert.throws(()=>p.validateReport(null),{name:'TypeError'});
 assert.throws(()=>p.validateReport([]),{name:'TypeError'});
 assert.throws(()=>p.validateReport({version:'market-data-approved'}),{name:'TypeError'});
});

test('10O search, filters and review status are local, deterministic and do not change input',()=>{
 const p=api(),x=sample(),before=structuredClone(x);
 const waiting=p.filterTasks(x.tasks,{
  priority:'all',signal:'all',activity:'awaiting',search:''});
 const logged=p.filterTasks(x.tasks,{
  priority:'all',signal:'all',activity:'logged',search:''});
 assert.equal(waiting.length,x.summary.untouchedResearchTasks);
 assert.equal(logged.length,x.summary.manualActivityLogged);
 const priority=p.filterTasks(x.tasks,{priority:'P0',signal:'all',activity:'all',search:''});
 assert.equal(priority.length,x.summary.priorityP0);
 const scoped=p.filterTasks(x.tasks,{
  priority:'all',signal:'capacity',activity:'all',search:'crosswalk'});
 assert.ok(scoped.length>=1);
 assert.ok(scoped.every(t=>t.signal==='capacity'));
 assert.deepEqual(x,before);
});

test('10O browser boot renders locally with controlled DOM nodes and no injected HTML',async()=>{
 const p=api(),v=browserDocument();
 p.boot(v.doc);
 assert.match(v.map.get('origin').textContent,/FICTIONAL/);
 assert.match(markup,/Demo mode: 5 illustrative tasks/);
 assert.equal(v.map.get('signals').children.length,3);
 assert.equal(v.map.get('task-list').children.length,5);
 const navigation=v.nav.find(x=>x.dataset.target==='queue');
 await navigation.dispatch('click');
 assert.equal(v.sections.find(x=>x.dataset.section==='queue').hidden,false);
 assert.equal(v.sections.find(x=>x.dataset.section==='overview').hidden,true);
 const filter=v.map.get('priority-filter');filter.value='P0';
 await filter.dispatch('change');
 assert.equal(v.map.get('task-list').children.length,3);
 const search=v.map.get('search');search.value='suppressed';
 await search.dispatch('input');
 assert.equal(v.map.get('task-list').children.length,1);
 const reset=v.map.get('reset');await reset.dispatch('click');
 assert.equal(v.map.get('task-list').children.length,5);
 assert.match(v.map.get('load-status').textContent,/No data saved or transmitted/);
});

test('10O local file picker imports 10N JSON in memory and refuses unsafe or invalid files',async()=>{
 const p=api(),v=browserDocument();
 p.boot(v.doc);
 const picker=v.map.get('report-file');
 const valid=JSON.stringify(sample());
 assert.ok(valid.length<524288);
 await picker.dispatch('change',{target:{
  files:[{name:'example.operator-workspace-report.json',size:valid.length,
   text:async()=>valid}],value:''}});
 assert.match(v.map.get('origin').textContent,/UNVERIFIED LOCAL REPORT/);
 assert.ok(v.map.get('task-list').children.length>5);
 assert.match(v.map.get('load-status').textContent,/Nothing was uploaded/);
 const original=v.map.get('task-list').children.length;
 const forged={...sample(),marketDirectionEstablished:true};
 const invalid=JSON.stringify(forged);
 await picker.dispatch('change',{target:{
  files:[{name:'forged.json',size:invalid.length,text:async()=>invalid}],value:''}});
 assert.match(v.map.get('load-status').textContent,/File rejected/);
 assert.equal(v.map.get('task-list').children.length,original);
 await picker.dispatch('change',{target:{
  files:[{name:'huge.json',size:524289,text:async()=>{throw Error('Must not read');}}],value:''}});
 assert.match(v.map.get('load-status').textContent,/up to 512 KiB/);
 assert.equal(v.map.get('task-list').children.length,original);
});

test('10O malicious-looking unverified text remains DOM textContent, never interpreted markup',async()=>{
 const p=api(),v=browserDocument(),w=structuredClone(sample());
 const marker='<img src=x onerror=alert(1)>';
 w.research.market=marker;
 w.research.question=marker;
 w.tasks[0].question=marker;
 const text=JSON.stringify(w);
 p.boot(v.doc);
 const picker=v.map.get('report-file');
 await picker.dispatch('change',{target:{files:[{
  name:'private.operator-workspace-report.json',size:text.length,text:async()=>text,
 }],value:''}});
 assert.equal(v.map.get('market-title').textContent,marker);
 assert.equal(v.map.get('market-question').textContent,marker);
 assert.equal(v.map.get('task-list').children[0].children.some(x=>x.tagName==='IMG'),false);
 assert.equal(v.map.get('load-status').textContent.includes('opened'),true);
});

test('10O import file cap and view remain completely in-browser; no local writes or deployed backend hooks',()=>{
 const p=api();
 assert.equal(p.MAX_FILE_BYTES,524288);
 assert.match(markup,/type="file"/);
 assert.match(markup,/type="search"/);
 assert.match(markup,/aria-current="page"/);
 assert.match(markup,/aria-live="polite"/);
 assert.match(markup,/NOT A MARKET VERDICT/);
 assert.doesNotMatch(markup,/MI_API_TOKEN|Authorization: Bearer|https?:\/\/api\./i);
});
