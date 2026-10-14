import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assessOfflineEvidenceQuality} from '../shared/offlineEvidenceQuality.js';
import {GAP_QUEUE_MODE,MAX_GAP_TASKS,prepareOfflineEvidenceGapQueue,
 renderOfflineEvidenceGapQueue} from '../shared/offlineEvidenceGapQueue.js';

const EXAMPLE=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const CLI=fileURLToPath(new URL('../scripts/prepare-evidence-gaps.mjs',import.meta.url));
const clone=()=>JSON.parse(readFileSync(EXAMPLE,'utf8'));
const queue=()=>prepareOfflineEvidenceGapQueue(clone());
const kinds=p=>p.tasks.map(x=>x.issueCode);
const find=(p,signal,code)=>p.tasks.find(x=>x.signal===signal&&x.issueCode===code);

test('10L deterministic demo produces actionable P0/P1/P2 manual tasks without approval',()=>{
 const p=queue();
 assert.equal(p.mode,GAP_QUEUE_MODE);
 assert.equal(p.origin,'fictional_demo');
 assert.equal(p.status,'HUMAN_RESEARCH_TASKS_ONLY_NOT_EXECUTABLE');
 assert.equal(p.summary.totalProposed,p.tasks.length);
 assert.equal(p.summary.omittedForBound,0);
 assert.equal(p.summary.listed,p.tasks.length);
 assert.equal(p.summary.signalsWithGaps,3);
 assert.ok(p.summary.P0>0);
 assert.ok(p.summary.P1>0);
 assert.ok(p.summary.P2>0);
 assert.equal(p.summary.P0+p.summary.P1+p.summary.P2,p.tasks.length);
 assert.equal(p.prioritiesRepresentReviewOrderNotMarketImpact,true);
 assert.equal(p.incompleteTaskList,false);
 assert.equal(new Set(p.tasks.map(x=>x.id)).size,p.tasks.length);
 for(const k of ['independentCorroborationEstablished','marketDirectionEstablished',
  'economicGrowthEstablished','analystAutoRunAllowed','publicationEligible',
  'decisionReady','sourceCollectionEnabled','sourceAccessApproved','productionReady'])
  assert.equal(p[k],false,k);
 for(const k of ['scheduledTasksCreated','networkRequests','searchEngineRequests',
  'paidModelCalls','cloudflareWrites','d1Writes','localWrites',
  'manuallyVerifiedSources'])assert.equal(p[k],0,k);
 assert.equal(p.tasks.every(t=>t.status==='PENDING_HUMAN_RESEARCH'&&
  t.executed===false&&t.rightsApproved===false&&
  t.sourceIndependentlyVerified===false&&t.publicationEligible===false),true);
 assert.match(renderOfflineEvidenceGapQueue(p),/FICTIONAL DEMO ONLY/);
 assert.match(renderOfflineEvidenceGapQueue(p),/searches NOT executed/);
});
test('10L primary proof and exact-scope opposition are research, not a verified contradiction',()=>{
 const p=queue();
 const primary=find(p,'demand','source_claims_and_values_not_independently_verified');
 assert.ok(primary);
 assert.equal(primary.priority,'P0');
 assert.ok(primary.sourceRefs.length>=2);
 assert.match(primary.requiredManualProof,/Inspect the original source manually/);
 const contested=find(p,'demand','scope_matched_opposing_operator_tags');
 assert.ok(contested);
 assert.equal(contested.priority,'P0');
 assert.equal(contested.scope.indicatorId,'order_index');
 assert.equal(contested.scope.unit,'index');
 assert.equal(contested.scope.referenceYear,2026);
 assert.equal(contested.sourceRefs.length,3);
 assert.equal(new Set(contested.sourceRefs.map(x=>x.operatorDeclaredOriginal)).size,2);
 assert.equal(contested.sourceIndependentlyVerified,false);
 assert.equal(p.independentCorroborationEstablished,false);
 assert.equal(p.marketDirectionEstablished,false);
});
test('10L targets duplicate republication, suppression and NAICS-vintage mismatch',()=>{
 const p=queue();
 const duplicate=find(p,'demand','republication_not_independent_confirmation');
 assert.ok(duplicate);
 assert.equal(duplicate.sourceRefs.length,2);
 assert.equal(new Set(duplicate.sourceRefs.map(x=>x.operatorDeclaredOriginal)).size,1);
 assert.equal(duplicate.sourceRefs.every(x=>x.sourceUrl.startsWith('https://')),true);
 const missing=find(p,'capacity','missing_or_suppressed_must_not_be_zero');
 assert.ok(missing);
 assert.equal(missing.priority,'P0');
 assert.deepEqual(missing.sourceRefs.map(x=>x.sourceId),['source_test_cbp']);
 assert.match(missing.requiredManualProof,/preserve null, not zero/i);
 const vintage=find(p,'capacity','unverified_2017_2022_naics_crosswalk');
 assert.ok(vintage);
 assert.equal(vintage.priority,'P0');
 assert.equal(vintage.sourceRefs.length,2);
 assert.match(vintage.requiredManualProof,/not automatically join/);
 assert.equal(p.decisionReady,false);
});
test('10L uncertain/undated qualitative evidence produces specific manual date and metric tasks',()=>{
 const p=queue();
 const date=find(p,'risk','stale_or_unknown_publisher_date');
 const qual=find(p,'risk','qualitative_tags_are_not_numeric_corroboration');
 const number=find(p,'risk','no_recent_comparable_numeric_observations');
 assert.ok(date);assert.ok(qual);assert.ok(number);
 assert.equal(date.sourceRefs.length,1);
 assert.equal(qual.priority,'P2');
 assert.equal(number.priority,'P1');
 assert.ok(p.tasks.every(t=>t.requiredManualProof.length>=30&&
  t.question.length>=30));
});
test('10L same claimed original with opposite operator tags is not cross-publisher opposition',()=>{
 const input=clone();
 input.annotations[2].rootDocumentId=input.annotations[0].rootDocumentId;
 const p=prepareOfflineEvidenceGapQueue(input);
 const issue=find(p,'demand','same_original_has_opposing_operator_tags');
 assert.ok(issue);
 assert.equal(issue.priority,'P0');
 assert.equal(find(p,'demand','scope_matched_opposing_operator_tags'),undefined);
 assert.equal(p.independentCorroborationEstablished,false);
});
test('10L no evidence still yields bounded research tasks without fabricated sources',()=>{
 const input=clone();
 input.brief.cards=[];
 input.annotations=[];
 const p=prepareOfflineEvidenceGapQueue(input);
 for(const signal of ['demand','capacity','risk']){
  const primary=find(p,signal,'missing_signal_evidence');
  assert.ok(primary);
  assert.equal(primary.sourceRefs.length,0);
  assert.equal(primary.priority,'P0');
 }
 assert.ok(p.issueCodes.includes('no_evidence'));
 assert.equal(p.summary.signalsWithGaps,3);
 assert.equal(p.publicationEligible,false);
});
test('10L deterministic for reordered operator annotations and does not mutate inputs',()=>{
 const input=clone(),prior=structuredClone(input);
 const first=prepareOfflineEvidenceGapQueue(input);
 input.annotations.reverse();
 const second=prepareOfflineEvidenceGapQueue(input);
 assert.deepEqual(second,first);
 assert.deepEqual(prior,clone());
 assert.equal(prior.version,input.version);
});
test('10L refuses user-supplied report approval and hostile source annotations',()=>{
 const a=clone(),b=assessOfflineEvidenceQuality(clone());
 const variants=[
  x=>{x.networkRequests=1;},
  x=>{x.status='approved';},
  x=>{x.brief.origin='search_discovered';},
  x=>{x.brief.origin='bing_news_discovered';},
  x=>{x.brief.cards[0].polarity='verified';},
  x=>{x.annotations[0].sourceId='source_test_forged';},
  x=>{x.annotations[0].sourceRole='independently_approved';},
  x=>{x.annotations[0].valueStatus='suppressed';x.annotations[0].value='0';},
  x=>{x.annotations[3].value='0';},
  x=>{x.annotations[0].naicsVintage='2022';},
  x=>{x.annotations.push(structuredClone(x.annotations[0]));},
 ];
 for(const change of variants){
  const x=structuredClone(a);change(x);
  assert.throws(()=>prepareOfflineEvidenceGapQueue(x),TypeError,String(change));
 }
 assert.throws(()=>prepareOfflineEvidenceGapQueue(b),TypeError);
});
test('10L renderer refuses forged source permissions, auto-run or modified tasks',()=>{
 const p=queue();
 const variants=[
  {...p,marketDirectionEstablished:true},
  {...p,sourceAccessApproved:true},
  {...p,sourceCollectionEnabled:true},
  {...p,productionReady:true},
  {...p,decisionReady:true},
  {...p,networkRequests:1},
  {...p,searchEngineRequests:1},
  {...p,scheduledTasksCreated:1},
  {...p,paidModelCalls:1},
  {...p,cloudflareWrites:1},
  {...p,tasks:p.tasks.map((t,i)=>i? t:{...t,executed:true})},
  {...p,tasks:p.tasks.map((t,i)=>i? t:{...t,rightsApproved:true})},
  {...p,tasks:p.tasks.map((t,i)=>i? t:{...t,sourceIndependentlyVerified:true})},
 ];
 for(const x of variants)assert.throws(()=>renderOfflineEvidenceGapQueue(x),TypeError);
});
test('10L source cap truncates lower-priority tasks explicitly while keeping review-only flags',()=>{
 const x=clone();
 const signals=['demand','capacity','supply','cost','policy','technology','risk','confidence_context'];
 x.brief.research.signalTypes=signals;
 x.brief.research.maxSources=10;
 x.brief.cards=[];x.annotations=[];
 const asOf='2026-10-14T14:00:00Z';
 for(let i=0;i<signals.length;i++){
  const signal=signals[i],sid='source_test_cluster_'+i;
  for(let j=0;j<3;j++){
   const url='https://cluster.example.org/fictional/'+i+'/'+j;
   const old=j===2;
   x.brief.cards.push({
    sourceId:sid,publisher:'Fictional Publisher '+i+' '+j,url,
    title:'Fictional diagnostic source '+i+' '+j,
    publishedAt:old?'2025-01-01T00:00:00Z':'2026-10-11T10:00:00Z',
    capturedAt:asOf,signalType:signal,
    polarity:old?'contradicts':'supports',
    note:'Fictional operator research note for a demonstration, not publisher evidence.',
   });
   x.annotations.push({
    sourceId:sid,url,rootDocumentId:'root_demo_copied_'+i,
    sourceRole:j===0?'primary_release':'secondary_report',
    indicatorId:'example_orders',unit:j===1?'persons':'index',
    geography:'US',referenceYear:old?2023:2026,
    naicsVintage:j===1?'2022':'2017',naicsCode:'336412',
    methodologyId:j===1?'example_method_b':'example_method_a',
    valueStatus:old?'suppressed':'reported',value:old?null:'101.0',
   });
  }
 }
 const p=prepareOfflineEvidenceGapQueue(x);
 assert.ok(p.summary.totalProposed>MAX_GAP_TASKS,
  'Fixture must exercise explicit queue truncation');
 assert.equal(p.summary.listed,MAX_GAP_TASKS);
 assert.equal(p.tasks.length,MAX_GAP_TASKS);
 assert.equal(p.incompleteTaskList,true);
 assert.equal(p.summary.omittedForBound,p.summary.totalProposed-MAX_GAP_TASKS);
 assert.equal(p.tasks.every(t=>t.executed===false),true);
 assert.match(renderOfflineEvidenceGapQueue(p),/queue is incomplete/);
});
test('10L CLI prints the fictional demo, never opens a publisher',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10l-demo-'));
 try{
  const p=spawnSync(process.execPath,[CLI,'--demo'],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.match(p.stdout,/FICTIONAL DEMO ONLY/);
  assert.match(p.stdout,/P0 manual verification tasks/);
  assert.match(p.stdout,/no HTTP|zero network/i);
  assert.equal(existsSync(join(dir,'cbp23st.zip')),false);
  assert.equal(existsSync(join(dir,'demo.operator-evidence-gap-report.json')),false);
  const help=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(help.status,0,help.stderr);
  assert.match(help.stdout,/no search/i);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10L CLI reads only a bounded local file and writes no-clobber ignored report',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10l-write-'));
 const input='demo.operator-evidence-quality.json';
 const output='demo.operator-evidence-gap-report.json';
 try{
  writeFileSync(join(dir,input),JSON.stringify(clone()));
  const args=['--input-file',input,'--save-report-file',output];
  const p=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  const packet=JSON.parse(readFileSync(join(dir,output),'utf8'));
  assert.equal(packet.sourceAccessApproved,false);
  assert.equal(packet.networkRequests,0);
  assert.equal(packet.summary.signalsWithGaps,3);
  const second=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(second.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10L CLI rejects traversal, missing inputs, malformed review data and symlinks',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10l-invalid-'));
 const input='valid.operator-evidence-quality.json';
 try{
  writeFileSync(join(dir,input),JSON.stringify(clone()));
  const cases=[
   [],['--input-file','../'+input],['--input-file','missing.operator-evidence-quality.json'],
   ['--input-file','cbp23st.zip'],['--demo','--input-file',input],
   ['--demo','--demo'],['--fetch','https://www.census.gov'],
   ['--execute','true'],['--input-file',input,'--input-file',input],
   ['--demo','--save-report-file','../other.operator-evidence-gap-report.json'],
   ['--save-report-file','orphan.operator-evidence-gap-report.json'],
  ];
  for(const args of cases){
   const proc=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(proc.status,0,args.join(' '));
  }
  const bad=clone();bad.productionReady=true;
  writeFileSync(join(dir,'forged.operator-evidence-quality.json'),JSON.stringify(bad));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'forged.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'broken.operator-evidence-quality.json'),'{bad');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'broken.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'huge.operator-evidence-quality.json'),'x'.repeat(65537));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'huge.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
  try{symlinkSync(join(dir,input),join(dir,'alias.operator-evidence-quality.json'));}
  catch{t.diagnostic('Symlinks not supported');return;}
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'alias.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
