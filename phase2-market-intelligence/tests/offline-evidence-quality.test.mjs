import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {QUALITY_INPUT_VERSION,QUALITY_REPORT_MODE,
 assessOfflineEvidenceQuality,renderOfflineEvidenceQuality}
 from '../shared/offlineEvidenceQuality.js';
const sampleUrl=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const CLI=fileURLToPath(new URL('../scripts/assess-evidence-quality.mjs',import.meta.url));
const clone=()=>JSON.parse(readFileSync(sampleUrl,'utf8'));
const sample=()=>assessOfflineEvidenceQuality(clone());

test('10K fictional demo yields only blocked interpretation with zero external operations',()=>{
 const packet=sample();
 assert.equal(packet.mode,QUALITY_REPORT_MODE);
 assert.equal(packet.origin,'fictional_demo');
 assert.equal(packet.summary.cards,6);
 assert.equal(packet.summary.operatorDeclaredRoots,5);
 assert.equal(packet.summary.repeatedRoots,1);
 assert.equal(packet.summary.publisherLabels,6);
 assert.equal(packet.summary.independentlyVerifiedSources,0);
 assert.equal(packet.summary.verifiedMarketSignals,0);
 for(const k of ['independentEvidenceEstablished','marketDirectionEstablished',
  'economicGrowthEstablished','decisionReady','publicationEligible',
  'analystAutoRunAllowed','sourceCollectionEnabled','publisherRightsVerified',
  'productionReady'])assert.equal(packet[k],false,k);
 for(const k of ['networkRequests','cloudflareWrites','modelCalls'])
  assert.equal(packet[k],0,k);
 assert.equal(packet.noAutoCrosswalk,true);
 assert.equal(packet.missingNeverZero,true);
 assert.equal(packet.suppressedNeverZero,true);
 assert.match(renderOfflineEvidenceQuality(packet),/FICTIONAL DEMO ONLY/);
 assert.match(renderOfflineEvidenceQuality(packet),/Market verdict:\*\* NOT ESTABLISHED/);
});
test('10K possible opposition is operator-tagged only and duplicate republication is not corroboration',()=>{
 const packet=sample();
 const d=packet.signals.find(s=>s.signal==='demand');
 assert.equal(d.cardCount,3);
 assert.equal(d.operatorRoots,2);
 assert.equal(d.comparableOperatorCards,3);
 assert.equal(d.scopes.length,1);
 assert.equal(d.scopes[0].taggedSupports,2);
 assert.equal(d.scopes[0].taggedContradicts,1);
 assert.equal(d.scopes[0].operatorTaggedPotentialOpposition,true);
 assert.equal(d.scopes[0].independentlyVerifiedOpposition,false);
 assert.equal(d.scopes[0].independentSourcesProven,false);
 assert.ok(d.issues.includes('republication_not_independent_confirmation'));
 assert.equal(packet.repeatedOperatorRoots[0].cardCount,2);
 assert.equal(packet.repeatedOperatorRoots[0].urls,2);
 assert.equal(packet.summary.signalsWithPotentialOpposition,1);
 assert.equal(packet.independentEvidenceEstablished,false);
});
test('10K opposing tags copied from SAME declared original cannot create cross-source opposition',()=>{
 const x=clone();
 x.annotations[2].rootDocumentId=x.annotations[0].rootDocumentId;
 const p=assessOfflineEvidenceQuality(x);
 const d=p.signals.find(v=>v.signal==='demand');
 assert.equal(d.operatorTaggedPotentialOpposition,false);
 assert.ok(d.issues.includes('same_original_has_opposing_operator_tags'));
 assert.ok(d.issues.includes('no_scope_matched_counter_signal_from_distinct_reported_roots'));
 assert.equal(d.verifiedContradictions,0);
});
test('10K suppressed values remain unknown, historical CBP and NAICS 2017/2022 never auto-join',()=>{
 const p=sample();
 const x=p.signals.find(v=>v.signal==='capacity');
 assert.equal(x.cardCount,2);
 assert.equal(x.unknownOrSuppressed,1);
 assert.equal(x.comparableOperatorCards,1);
 assert.equal(x.operatorTaggedPotentialOpposition,false);
 assert.ok(x.issues.includes('missing_or_suppressed_must_not_be_zero'));
 assert.ok(x.issues.includes('historical_values_do_not_prove_current_market_demand'));
 assert.ok(x.issues.includes('unverified_2017_2022_naics_crosswalk'));
 assert.ok(x.issues.includes('different_reference_years_not_comparable'));
 assert.equal(p.annotations.find(v=>v.sourceId==='source_test_cbp').value,null);
 assert.equal(p.noAutoCrosswalk,true);
 assert.equal(p.economicGrowthEstablished,false);
});
test('10K missing publisher date and qualitative note cannot become a quantitative claim',()=>{
 const p=sample();
 const r=p.signals.find(v=>v.signal==='risk');
 assert.equal(r.staleOrUnknownDate,1);
 assert.equal(r.comparableOperatorCards,0);
 assert.ok(r.issues.includes('stale_or_unknown_publisher_date'));
 assert.ok(r.issues.includes('qualitative_tags_are_not_numeric_corroboration'));
 assert.ok(r.issues.includes('no_recent_comparable_numeric_observations'));
 assert.equal(r.marketDirection,'not_established');
});
test('10K empty evidence is a blocked report with every requested signal missing',()=>{
 const x=clone();
 x.brief.cards=[];
 x.annotations=[];
 const p=assessOfflineEvidenceQuality(x);
 assert.equal(p.summary.cards,0);
 assert.ok(p.issueCodes.includes('no_evidence'));
 assert.equal(p.signals.every(s=>s.issues.includes('missing_signal_evidence')),true);
 assert.equal(p.decisionReady,false);
 assert.equal(p.publicationEligible,false);
});
test('10K rejects forged permissions, non-local sources, annotations without exact corresponding cards',()=>{
 const mutations=[
  x=>{x.version='wrong';},
  x=>{x.independentlyVerifiedSources=9;},
  x=>{x.brief.origin='search_discovered';},
  x=>{x.brief.origin='bing_news_discovered';},
  x=>{x.annotations.pop();},
  x=>{x.annotations[1]=structuredClone(x.annotations[0]);},
  x=>{x.annotations[0].url='https://untrusted.example.org/elsewhere';},
  x=>{x.annotations[0].publisherRightsVerified=true;},
  x=>{x.annotations[0].rootDocumentId='root_bad';},
  x=>{x.annotations[0].sourceRole='verified';},
  x=>{x.annotations[0].indicatorId='employment|growth';},
  x=>{x.annotations[0].methodologyId='';},
  x=>{x.annotations[0].geography='00';},
  x=>{x.annotations[0].geography='USA';},
  x=>{x.annotations[0].referenceYear=2027;},
  x=>{x.annotations[0].naicsVintage='2022';},
  x=>{x.annotations[0].naicsCode='336412';},
  x=>{x.annotations[0].valueStatus='verified';},
  x=>{x.annotations[0].value='1e200';},
  x=>{x.annotations[0].value='-3';},
  x=>{x.annotations[0].value=105.1;},
  x=>{x.annotations[3].value='0';},
  x=>{x.annotations[3].valueStatus='reported';x.annotations[3].value=null;},
  x=>{x.annotations[5].valueStatus='reported';x.annotations[5].value='1';},
  x=>{x.annotations[5].value='0';},
  x=>{x.annotations[5].unit='persons';},
 ];
 for(const edit of mutations){
  const x=clone();edit(x);
  assert.throws(()=>assessOfflineEvidenceQuality(x),TypeError,String(edit));
 }
});
test('10K allows a reported numeric zero ONLY when explicitly reported, never for suppression',()=>{
 const x=clone();
 x.annotations[4].value='0';
 const p=assessOfflineEvidenceQuality(x);
 assert.equal(p.annotations.find(v=>v.sourceId==='source_test_capacity').value,'0');
 assert.equal(p.marketDirectionEstablished,false);
});
test('10K operator supplied external URLs are still never authenticated or independent',()=>{
 const x=clone();
 x.brief.origin='operator_supplied';
 x.brief.cards.forEach((c,i)=>{
  c.sourceId='source_manual_demo_'+i;
  c.url='https://www.census.gov/demo/offline-research-note-'+i;
  x.annotations[i].sourceId=c.sourceId;
  x.annotations[i].url=c.url;
 });
 const p=assessOfflineEvidenceQuality(x);
 assert.equal(p.origin,'operator_supplied');
 assert.equal(p.summary.independentlyVerifiedSources,0);
 assert.equal(p.publisherRightsVerified,false);
 assert.equal(p.sourceCollectionEnabled,false);
 assert.match(renderOfflineEvidenceQuality(p),/OPERATOR CLAIMS ONLY/);
});
test('10K renderer rejects attempts to publish or enable inference',()=>{
 const p=sample();
 const invalid=[
  {...p,marketDirectionEstablished:true},{...p,decisionReady:true},
  {...p,publicationEligible:true},{...p,sourceCollectionEnabled:true},
  {...p,networkRequests:1},{...p,cloudflareWrites:1},
  {...p,modelCalls:1},{...p,noAutoCrosswalk:false},
  {...p,suppressedNeverZero:false},{...p,independentEvidenceEstablished:true},
 ];
 for(const item of invalid)assert.throws(()=>renderOfflineEvidenceQuality(item),TypeError);
});
test('10K CLI demo shows source notes without creating files or contacting publishers',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10k-demo-'));
 try{
  const p=spawnSync(process.execPath,[CLI,'--demo'],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.match(p.stdout,/FICTIONAL DEMO ONLY/);
  assert.match(p.stdout,/NOT ESTABLISHED/);
  assert.equal(existsSync(join(dir,'cbp23st.zip')),false);
  assert.equal(existsSync(join(dir,'example.operator-evidence-quality-report.json')),false);
  const help=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(help.status,0,help.stderr);
  assert.match(help.stdout,/No HTTP/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10K CLI optional local read and no-overwrite report remain safe',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10k-files-'));
 const input='demo.operator-evidence-quality.json';
 const output='demo.operator-evidence-quality-report.json';
 try{
  writeFileSync(join(dir,input),JSON.stringify(clone()));
  const args=['--input-file',input,'--save-report-file',output];
  const p=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  const report=JSON.parse(readFileSync(join(dir,output),'utf8'));
  assert.equal(report.decisionReady,false);
  assert.equal(report.summary.cards,6);
  assert.equal(report.networkRequests,0);
  const again=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(again.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10K CLI refuses traversal, unsafe flags, forged JSON and symlinks',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10k-bad-'));
 try{
  const input='good.operator-evidence-quality.json';
  writeFileSync(join(dir,input),JSON.stringify(clone()));
  const cases=[
   ['--input-file','../'+input],['--input-file','missing.operator-evidence-quality.json'],
   ['--input-file','bad.zip'],['--demo','--input-file',input],
   ['--save-report-file','../exfil.operator-evidence-quality-report.json','--demo'],
   ['--fetch','https://www.census.gov'],['--execute','true'],
   ['--input-file',input,'--input-file',input],
   ['--demo','--demo'],[],
  ];
  for(const args of cases)
   assert.notEqual(spawnSync(process.execPath,[CLI,...args],{
    cwd:dir,encoding:'utf8',
   }).status,0,args.join(' '));
  const unsafe=clone();unsafe.decisionReady=true;
  writeFileSync(join(dir,'forged.operator-evidence-quality.json'),JSON.stringify(unsafe));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'forged.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'broken.operator-evidence-quality.json'),'{bad');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'broken.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
  try{
   symlinkSync(join(dir,input),join(dir,'link.operator-evidence-quality.json'));
  }catch{t.diagnostic('OS disallows creating symlinks');return;}
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'link.operator-evidence-quality.json'],{cwd:dir,encoding:'utf8'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
