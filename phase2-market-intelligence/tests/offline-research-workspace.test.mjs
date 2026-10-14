import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assessOfflineEvidenceQuality} from '../shared/offlineEvidenceQuality.js';
import {prepareOfflineEvidenceGapQueue} from '../shared/offlineEvidenceGapQueue.js';
import {createOfflineHumanResearchDraft,prepareOfflineHumanResearchReport}
 from '../shared/offlineHumanResearchReview.js';
import {WORKSPACE_MODE,buildOfflineResearchWorkspace,
 renderOfflineResearchWorkspaceMarkdown,
 renderOfflineResearchWorkspaceHtml} from '../shared/offlineResearchWorkspace.js';

const FILE=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const REVIEW=new URL('../examples/synthetic.human-research-activity.json',import.meta.url);
const CLI=fileURLToPath(new URL('../scripts/preview-research-workspace.mjs',import.meta.url));
const evidence=()=>JSON.parse(readFileSync(FILE,'utf8'));
const notes=()=>JSON.parse(readFileSync(REVIEW,'utf8')).reviews;
const input=()=>({...createOfflineHumanResearchDraft(evidence()),reviews:notes()});
const workspace=()=>buildOfflineResearchWorkspace(input());
const get=(w,code,signal)=>w.tasks.find(x=>x.issueCode===code&&x.signal===signal);

test('10N single recomputed input integrates accepted 10K, 10L and 10M exactly',()=>{
 const original=input(),a=assessOfflineEvidenceQuality(original.evidence);
 const b=prepareOfflineEvidenceGapQueue(original.evidence);
 const c=prepareOfflineHumanResearchReport(original);
 const w=buildOfflineResearchWorkspace(original);
 assert.equal(w.mode,WORKSPACE_MODE);
 assert.equal(w.origin,'fictional_demo');
 assert.equal(w.inputKind,'ORIGINAL_10M_UNVERIFIED_REVIEW');
 assert.equal(w.components.evidenceQuality,a.mode);
 assert.equal(w.components.gapQueue,b.mode);
 assert.equal(w.components.humanReview,c.mode);
 assert.equal(w.summary.submittedSourceCards,6);
 assert.equal(w.summary.declaredOriginalRoots,5);
 assert.equal(w.summary.repeatedRootFamilies,1);
 assert.equal(w.summary.missingOrSuppressedValues,1);
 assert.equal(w.summary.researchTasksProposed,b.summary.totalProposed);
 assert.equal(w.summary.researchTasksDisplayed,b.tasks.length);
 assert.equal(w.summary.priorityP0,b.summary.P0);
 assert.equal(w.summary.priorityP1,b.summary.P1);
 assert.equal(w.summary.priorityP2,b.summary.P2);
 assert.equal(w.summary.manualActivityLogged,4);
 assert.equal(w.summary.untouchedResearchTasks,c.summary.stillAwaitingOperatorReview);
 assert.equal(w.signals.length,3);
 assert.equal(w.tasks.length,c.entries.length);
 assert.equal(w.priorityFocus.length,Math.min(w.tasks.length,12));
 assert.deepEqual(w.priorityFocus,w.tasks.slice(0,12));
 assert.deepEqual(w.tasks.map(t=>t.taskId),b.tasks.map(t=>t.id));
 assert.equal(w.marketVerdict,'NOT_ESTABLISHED');
});
test('10N all apparently reviewed tasks remain pending independent verification and access',()=>{
 const w=workspace();
 for(const flag of ['independentEvidenceEstablished','publisherByteAuthentication',
  'sourceAccessApproved','sourceCollectionEnabled','marketDirectionEstablished',
  'economicGrowthEstablished','decisionReady','publicationEligible',
  'productionReady','analystAutoRunAllowed'])assert.equal(w[flag],false,flag);
 assert.equal(w.independentlyVerifiedSources,0);
 for(const k of ['publisherSearchesExecuted','publisherDownloadsExecuted',
  'paidModelCalls','d1ProductionWrites','cloudflareProductionWrites',
  'scheduledChecksCreated'])assert.equal(w[k],0,k);
 assert.equal(w.summary.verifiedClaims,0);
 assert.equal(w.summary.sourceApprovals,0);
 assert.equal(w.summary.publishableSignals,0);
 assert.equal(w.tasks.every(t=>t.factualVerificationEstablished===false&&
  t.rightsApproved===false&&t.readyForMarketConclusion===false&&
  t.requiresIndependentHumanFollowUp===true),true);
 assert.equal(w.signals.every(s=>s.verifiedContradictions===0&&
  s.independentPublishersVerified===0&&s.readyForMarketConclusion===false),true);
});
test('10N lineage collapse and apparent disagreement are visible, not treated as facts',()=>{
 const w=workspace(),angle=w.signals.find(x=>x.signal==='demand');
 assert.equal(angle.submittedSourceCards,3);
 assert.equal(angle.operatorDeclaredOriginals,2);
 assert.equal(angle.potentialOperatorTaggedOpposition,true);
 assert.equal(angle.verifiedContradictions,0);
 assert.equal(angle.scopeComparisons.length,1);
 assert.equal(angle.scopeComparisons[0].taggedSupports,2);
 assert.equal(angle.scopeComparisons[0].taggedContradicts,1);
 assert.equal(angle.scopeComparisons[0].independentlyConfirmed,false);
 const t=get(w,'scope_matched_opposing_operator_tags','demand');
 assert.ok(t);
 assert.equal(t.activityOutcome,'manual_conflict_noted');
 assert.equal(t.operatorCitationPointers.length,2);
 assert.equal(t.operatorCitationPointers.every(c=>c.inspectedIndependently===false),true);
 assert.equal(new Set(t.declaredSources.map(s=>s.reportedOriginal)).size,2);
 assert.equal(w.marketDirectionEstablished,false);
});
test('10N missing data, historical NAICS mismatch and unknown risk date stay explicit',()=>{
 const w=workspace();
 const capacity=w.signals.find(x=>x.signal==='capacity');
 assert.equal(capacity.suppressedOrMissingMeasurements,1);
 assert.ok(capacity.issueCodes.includes('unverified_2017_2022_naics_crosswalk'));
 assert.ok(capacity.issueCodes.includes('historical_values_do_not_prove_current_market_demand'));
 assert.equal(capacity.readyForMarketConclusion,false);
 const suppressed=get(w,'missing_or_suppressed_must_not_be_zero','capacity');
 assert.equal(suppressed.activityOutcome,'manual_document_checked');
 assert.equal(suppressed.factualVerificationEstablished,false);
 const undated=w.signals.find(x=>x.signal==='risk');
 assert.equal(undated.staleOrUnknownPublisherDates,1);
 assert.ok(undated.issueCodes.includes('stale_or_unknown_publisher_date'));
 const missing=get(w,'stale_or_unknown_publisher_date','risk');
 assert.equal(missing.activityOutcome,'manual_evidence_not_located');
 const naics=get(w,'unverified_2017_2022_naics_crosswalk','capacity');
 assert.equal(naics.activityOutcome,'manual_deferred');
 assert.equal(naics.readyForMarketConclusion,false);
});
test('10N human activity ordering does not change the report; input stays unmodified',()=>{
 const x=input(),snapshot=structuredClone(x);
 const a=buildOfflineResearchWorkspace(x);
 x.reviews.reverse();
 const b=buildOfflineResearchWorkspace(x);
 assert.deepEqual(a,b);
 assert.deepEqual(snapshot.evidence,x.evidence);
});
test('10N new users can start with zero recorded human checks and no fabricated evidence',()=>{
 const x=createOfflineHumanResearchDraft(evidence());
 const w=buildOfflineResearchWorkspace(x);
 assert.equal(w.summary.manualActivityLogged,0);
 assert.equal(w.summary.untouchedResearchTasks,w.tasks.length);
 assert.equal(w.tasks.every(t=>t.activityOutcome===null&&
  t.state==='AWAITING_HUMAN_REVIEW'),true);
 const empty=createOfflineHumanResearchDraft(evidence());
 empty.evidence.brief.cards=[];
 empty.evidence.annotations=[];
 const blank=buildOfflineResearchWorkspace(empty);
 assert.equal(blank.summary.submittedSourceCards,0);
 assert.equal(blank.signals.every(s=>s.submittedSourceCards===0),true);
 assert.ok(blank.tasks.length>0);
 assert.equal(blank.independentEvidenceEstablished,false);
});
test('10N full HTML is static, CSP-locked, and visibly non-publishable',()=>{
 const w=workspace(),page=renderOfflineResearchWorkspaceHtml(w);
 const md=renderOfflineResearchWorkspaceMarkdown(w);
 assert.match(page,/<!doctype html>/i);
 assert.match(page,/Content-Security-Policy/);
 assert.match(page,/default-src &#39;none&#39;/);
 assert.match(page,/connect-src &#39;none&#39;/);
 assert.match(page,/FICTIONAL DEMONSTRATION/);
 assert.match(page,/Manual research worklist/);
 assert.match(page,/NOT VERIFIED/);
 assert.match(page,/NO MARKET VERDICT/);
 assert.match(page,/No independent market verification/);
 assert.doesNotMatch(page,/<script\b|<iframe\b|<img\b|<link\b|<form\b|<a\b/gi);
 assert.doesNotMatch(page,/https?:\/\/.*?(?:<script|<img)/i);
 assert.match(md,/FICTIONAL DEMONSTRATION/);
 assert.match(md,/Market conclusion:\*\* NOT ESTABLISHED/);
 assert.match(md,/0 HTTP\/search requests/);
});
test('10N report escaping keeps untrusted operator words inert in HTML and Markdown',()=>{
 const x=input();
 x.reviews[0].notes='Human supplied report named North & South "Markets"; it is not authenticated by this fictional exercise.';
 const w=buildOfflineResearchWorkspace(x);
 // HTML shows only the operator next action, which must also be escaped.
 x.reviews[0].nextAction='Human should compare "North & South" publisher notes before calling them independent or comparable sources.';
 const page=renderOfflineResearchWorkspaceHtml(buildOfflineResearchWorkspace(x));
 assert.match(page,/&quot;North &amp; South&quot;/);
 assert.doesNotMatch(page,/<script\b|<img\b|<a\b/gi);
 assert.equal(w.sourceCollectionEnabled,false);
});
test('10N refuses precomputed data, forged source approval, and new review fields',()=>{
 const base=input();
 const cases=[
  x=>{x.version='chmi-preapproved-v2';},
  x=>{x.marketDirectionEstablished=true;},
  x=>{x.sourceCollectionEnabled=true;},
  x=>{x.evidence.version='precomputed-verified-source';},
  x=>{x.evidence.brief.origin='search_discovered';},
  x=>{x.evidence.annotations[0].publisherAuthenticated=true;},
  x=>{x.reviews[0].status='verified';},
  x=>{x.reviews[0].outcome='approved_for_production';},
  x=>{x.reviews[0].citations[0].contentVerified=true;},
  x=>{x.reviews[0].citations[0].url='https://127.0.0.1/secret';},
  x=>{x.reviews[1].taskId=x.reviews[0].taskId;},
 ];
 for(const change of cases){
  const x=structuredClone(base);change(x);
  assert.throws(()=>buildOfflineResearchWorkspace(x),TypeError,String(change));
 }
 assert.throws(()=>buildOfflineResearchWorkspace(assessOfflineEvidenceQuality(base.evidence)),TypeError);
 assert.throws(()=>buildOfflineResearchWorkspace(prepareOfflineEvidenceGapQueue(base.evidence)),TypeError);
 assert.throws(()=>buildOfflineResearchWorkspace(prepareOfflineHumanResearchReport(base)),TypeError);
});
test('10N both report formats reject tampered task, source or verified-outcome flags',()=>{
 const w=workspace();
 const variants=[
  {...w,marketVerdict:'GROWTH'},
  {...w,productionReady:true},{...w,sourceAccessApproved:true},
  {...w,marketDirectionEstablished:true},{...w,paidModelCalls:1},
  {...w,publisherDownloadsExecuted:1},{...w,d1ProductionWrites:1},
  {...w,summary:{...w.summary,verifiedClaims:1}},
  {...w,tasks:w.tasks.map((t,i)=>i?t:{...t,rightsApproved:true})},
  {...w,tasks:w.tasks.map((t,i)=>i?t:{...t,declaredSources:
   t.declaredSources.map((s,j)=>j? s:{...s,verified:true})})},
  {...w,tasks:w.tasks.map((t,i)=>i?t:{...t,operatorCitationPointers:
   t.operatorCitationPointers.length? t.operatorCitationPointers.map((c,j)=>
    j?c:{...c,inspectedIndependently:true}):[{inspectedIndependently:true}]})},
  {...w,signals:w.signals.map((s,i)=>i?s:{...s,verifiedContradictions:1})},
 ];
 for(const x of variants){
  assert.throws(()=>renderOfflineResearchWorkspaceMarkdown(x),TypeError);
  assert.throws(()=>renderOfflineResearchWorkspaceHtml(x),TypeError);
 }
});
test('10N queue caps and overflow propagate without inventing completed work',()=>{
 const x=evidence(),signals=['demand','capacity','supply','cost',
  'policy','technology','risk','confidence_context'];
 x.brief.research.signalTypes=signals;
 x.brief.research.maxSources=10;
 x.brief.cards=[];x.annotations=[];
 for(let i=0;i<signals.length;i++)for(let j=0;j<3;j++){
  const id='source_test_cluster_'+i,url='https://cluster.example.org/fictional/'+i+'/'+j;
  const old=j===2;
  x.brief.cards.push({
   sourceId:id,publisher:'Fictional Publisher '+i+' '+j,
   url,title:'Fictional report '+i+' '+j,
   publishedAt:old?'2025-01-01T00:00:00Z':'2026-10-11T10:00:00Z',
   capturedAt:'2026-10-14T14:00:00Z',signalType:signals[i],
   polarity:old?'contradicts':'supports',
   note:'Fictional demonstration report, not an authenticated original.',
  });
  x.annotations.push({
   sourceId:id,url,rootDocumentId:'root_demo_copied_'+i,
   sourceRole:j===0?'primary_release':'secondary_report',
   indicatorId:'example_orders',unit:j===1?'persons':'index',
   geography:'US',referenceYear:old?2023:2026,
   naicsVintage:j===1?'2022':'2017',naicsCode:'336412',
   methodologyId:j===1?'example_method_b':'example_method_a',
   valueStatus:old?'suppressed':'reported',value:old?null:'101.0',
  });
 }
 const w=buildOfflineResearchWorkspace(createOfflineHumanResearchDraft(x));
 assert.equal(w.queueIncomplete,true);
 assert.equal(w.tasks.length,72);
 assert.ok(w.summary.researchTasksNotDisplayed>0);
 assert.equal(w.summary.researchTasksProposed,
  72+w.summary.researchTasksNotDisplayed);
 assert.equal(w.summary.manualActivityLogged,0);
 assert.equal(w.summary.untouchedResearchTasks,72);
 assert.match(renderOfflineResearchWorkspaceMarkdown(w),/INCOMPLETE/);
});
test('10N CLI demo makes no files by default; HTML+JSON are opt-in and no-clobber',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10n-demo-'));
 const html='demo.operator-workspace.html',json='demo.operator-workspace-report.json';
 try{
  const preview=spawnSync(process.execPath,[CLI,'--demo'],{cwd:dir,encoding:'utf8'});
  assert.equal(preview.status,0,preview.stderr);
  assert.match(preview.stdout,/FICTIONAL DEMONSTRATION/);
  assert.match(preview.stdout,/NOT ESTABLISHED/);
  assert.equal(existsSync(join(dir,html)),false);
  assert.equal(existsSync(join(dir,json)),false);
  const args=['--demo','--save-report-file',json,'--save-html-file',html];
  const saved=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(saved.status,0,saved.stderr);
  const d=JSON.parse(readFileSync(join(dir,json),'utf8'));
  assert.equal(d.summary.manualActivityLogged,4);
  assert.equal(d.marketDirectionEstablished,false);
  const page=readFileSync(join(dir,html),'utf8');
  assert.match(page,/Content-Security-Policy/);
  assert.doesNotMatch(page,/<script\b|<a\b/gi);
  assert.notEqual(spawnSync(process.execPath,[CLI,...args],
   {cwd:dir,encoding:'utf8'}).status,0);
  const help=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(help.status,0);
  assert.match(help.stdout,/Everything is offline/i);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10N CLI takes existing 10K files or existing 10M reviews unchanged',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10n-local-'));
 try{
  const q='fixture.operator-evidence-quality.json',
   r='fixture.operator-human-review.json';
  writeFileSync(join(dir,q),JSON.stringify(evidence()));
  writeFileSync(join(dir,r),JSON.stringify(input()));
  const without=spawnSync(process.execPath,[CLI,'--from-quality-file',q],
   {cwd:dir,encoding:'utf8'});
  assert.equal(without.status,0,without.stderr);
  assert.match(without.stdout,/0 \|/);
  const withReview=spawnSync(process.execPath,[CLI,'--input-file',r],
   {cwd:dir,encoding:'utf8'});
  assert.equal(withReview.status,0,withReview.stderr);
  assert.match(withReview.stdout,/FICTIONAL DEMONSTRATION/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10N CLI rejects traversal, ZIP inputs, fetch flags, symlinks, oversized JSON and target collisions',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10n-invalid-'));
 const r='valid.operator-human-review.json';
 try{
  writeFileSync(join(dir,r),JSON.stringify(input()));
  const variants=[
   [],['--demo','--demo'],['--input-file','../'+r],
   ['--input-file','missing.operator-human-review.json'],
   ['--input-file','cbp23st.zip'],
   ['--from-quality-file','../bad.operator-evidence-quality.json'],
   ['--demo','--input-file',r],
   ['--fetch','https://www2.census.gov/'],
   ['--execute','true'],['--download','cbp23st.zip'],
   ['--demo','--save-html-file','../evil.operator-workspace.html'],
   ['--demo','--save-report-file','sample.json'],
   ['--demo','--save-html-file','sample.html'],
   ['--demo','--save-html-file','same.operator-workspace.html',
    '--save-html-file','other.operator-workspace.html'],
  ];
  for(const args of variants)
   assert.notEqual(spawnSync(process.execPath,[CLI,...args],
    {cwd:dir,encoding:'utf8'}).status,0,args.join(' '));
  const fake=input();fake.sourceCollectionEnabled=true;
  writeFileSync(join(dir,'fake.operator-human-review.json'),JSON.stringify(fake));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'fake.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'broken.operator-human-review.json'),'{bad');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'broken.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'huge.operator-human-review.json'),'x'.repeat(262145));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'huge.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  try{symlinkSync(join(dir,r),join(dir,'link.operator-human-review.json'));}
  catch{t.diagnostic('OS forbids symlinks');return;}
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'link.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
