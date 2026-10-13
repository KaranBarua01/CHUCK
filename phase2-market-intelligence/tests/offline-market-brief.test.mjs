import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildOfflineMarketBrief,renderOfflineMarketBrief}
 from '../shared/offlineMarketBrief.js';

const demo=JSON.parse(readFileSync(new URL('../examples/market-brief-demo.v1.json',import.meta.url),'utf8'));
const edit=(index,change)=>({...demo,cards:demo.cards.map((x,i)=>i===index?{...x,...change}:x)});

test('fictional source notes produce a bounded honest multi-angle market brief',()=>{
 const brief=buildOfflineMarketBrief(demo);
 assert.deepEqual(brief.coverage,{cards:5,sourceIds:3,publishers:3,
  domains:3,unknownOrOld:1,contradictoryCards:1});
 assert.deepEqual(brief.angles.map(a=>[a.signal,a.count,a.nextResearch]),[
  ['demand',2,'opposing'],['capacity',2,'challenge'],['risk',1,'corroborate'],
 ]);
 assert.equal(brief.externalRequests,0);
 assert.equal(brief.d1Writes,0);
 assert.equal(brief.modelCalls,0);
 assert.equal(brief.decisionReady,false);
 assert.ok(brief.angles.every(a=>a.direction==='not_established'));
 assert.ok(Object.isFrozen(brief)&&Object.isFrozen(brief.cards));
 const md=renderOfflineMarketBrief(brief);
 for(const term of ['UNVERIFIED','NOT READY','FICTIONAL DEMO',
  'Fictional factory orders bulletin','Fictional supplier orders caution',
  'ChatGPT handoff','Next research direction'])
  assert.ok(md.includes(term),term);
});

test('CLI prints complete offline demo report without cloud calls',()=>{
 const cli=fileURLToPath(new URL('../scripts/build-market-brief.mjs',import.meta.url));
 const example=fileURLToPath(new URL('../examples/market-brief-demo.v1.json',import.meta.url));
 const proc=spawnSync(process.execPath,[cli,example],{encoding:'utf8'});
 assert.equal(proc.status,0,proc.stderr);
 assert.match(proc.stdout,/Market Intelligence Brief — UNVERIFIED/);
 assert.match(proc.stdout,/Reconcile the opposing submitted notes/);
 assert.equal(proc.stderr,'');
});

test('empty manual input never invents data',()=>{
 const template=JSON.parse(readFileSync(new URL('../examples/market-brief-template.v1.json',import.meta.url),'utf8'));
 const brief=buildOfflineMarketBrief(template);
 assert.equal(brief.coverage.cards,0);
 assert.ok(brief.angles.every(a=>a.nextResearch==='missing'));
 assert.match(renderOfflineMarketBrief(brief),/No source notes supplied/);
});

test('rejects forged approvals, unsafe sources and false directional labels',()=>{
 for(const x of [{version:'bad'},{origin:'verified'},{collectionEnabled:true},
   {cards:null},{cards:Array.from({length:31},()=>demo.cards[0])}]){
   assert.throws(()=>buildOfflineMarketBrief({...demo,...x}),TypeError);
 }
 for(const change of [
  {publicationEligible:true},{reviewStatus:'approved'},{certainty:'verified'},
  {sourceId:'source_fed_board_press'},{sourceId:'source_manual_fake'},
  {url:'http://statistics.example.org/a'},
  {url:'https://unrelated.example.com/a'},
  {url:'https://statistics.example.org/a?token=bad'},
  {url:'https://statistics.example.org/a#fragment'},
  {url:'https://statistics.example.org/a)'},
  {title:'<script>alert</script>'},{signalType:'policy'},
  {polarity:'up'},{note:'short'},
  {publishedAt:'2027-01-01T00:00:00Z'},
  {capturedAt:'2026-10-13T16:00:00Z'},
  {capturedAt:'2026-02-30T00:00:00Z'},
 ]){
   assert.throws(()=>buildOfflineMarketBrief(edit(0,change)),TypeError,JSON.stringify(change));
 }
 assert.throws(()=>buildOfflineMarketBrief(edit(0,{note:null})),TypeError);
});

test('source count, duplicate links and dates are bounded',()=>{
 assert.throws(()=>buildOfflineMarketBrief({...demo,research:{...demo.research,maxSources:2}}),/Source count/);
 assert.throws(()=>buildOfflineMarketBrief({...demo,asOf:'now'}),/UTC/);
 assert.throws(()=>buildOfflineMarketBrief({...demo,cards:[...demo.cards,demo.cards[0]]}),/Duplicate/);
});

test('manual links can generate an unverified brief but cannot impersonate fixtures',()=>{
 const manual={...demo,origin:'operator_supplied',cards:[{
  ...demo.cards[0],sourceId:'source_manual_statistics',
  url:'https://www.example.com/report'}]};
 const brief=buildOfflineMarketBrief(manual);
 assert.equal(brief.coverage.cards,1);
 assert.equal(brief.decisionReady,false);
 assert.doesNotMatch(renderOfflineMarketBrief(brief),/FICTIONAL DEMO/);
 assert.throws(()=>buildOfflineMarketBrief({...manual,cards:[{...manual.cards[0],
  url:'https://statistics.example.org/a'}]}),/origin/);
});

test('no Collector, Analyst or external source execution is wired by this build',()=>{
 const code=readFileSync(new URL('../shared/offlineMarketBrief.js',import.meta.url),'utf8');
 const cli=readFileSync(new URL('../scripts/build-market-brief.mjs',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 for(const part of [code,cli]){
  assert.doesNotMatch(part,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
 assert.ok(collector.includes('status: 404'));
 assert.doesNotMatch(collector,/offlineMarketBrief/);
 assert.throws(()=>renderOfflineMarketBrief({
  ...buildOfflineMarketBrief(demo),publicationEligible:true}),TypeError);
});


test('full offline RSS response-to-D1-plan pipeline produces an unverified Markdown market brief',()=>{
 const cli=fileURLToPath(new URL('../scripts/demo-rss-market-brief.mjs',import.meta.url));
 const proc=spawnSync(process.execPath,[cli],{encoding:'utf8'});
 assert.equal(proc.status,0,proc.stderr);
 assert.equal(proc.stderr,'');
 assert.match(proc.stdout,/Market Intelligence Brief — UNVERIFIED/);
 assert.match(proc.stdout,/Factory orders & capacity update/);
 assert.match(proc.stdout,/Manufacturing investment outlook/);
 assert.match(proc.stdout,/No source notes supplied|Headline metadata only/);
 assert.match(proc.stdout,/NOT READY/);
 assert.match(proc.stdout,/Cards: 2; source IDs: 1; publishers: 1; domains: 1/);
 assert.match(proc.stdout,/FICTIONAL DEMO; NOT REAL MARKET DATA/);
 assert.doesNotMatch(proc.stdout,/verified market conclusion/i);
 const code=readFileSync(new URL('../scripts/demo-rss-market-brief.mjs',import.meta.url),'utf8');
 assert.match(code,/planOfflineResponseToD1Documents/);
 assert.match(code,/integrated\.plan\.statements/);
 assert.match(code,/normalizeSignal/);
 assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy/);
});

test('undated publisher evidence is not incorrectly labelled as a stale feed record',()=>{
 const brief=buildOfflineMarketBrief({...demo,cards:demo.cards.map(c=>({...c,publishedAt:null}))});
 const rendered=renderOfflineMarketBrief(brief);
 assert.match(rendered,/Publisher publication date unknown or outside/);
 assert.match(rendered,/publisher publication date unverified; feed recency checked separately/);
 assert.doesNotMatch(rendered,/date unknown or outside lookback/);
});
