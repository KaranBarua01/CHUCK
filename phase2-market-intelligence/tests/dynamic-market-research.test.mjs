import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseDynamicResearchArgs,prepareDynamicResearch,renderDynamicResearch}
  from '../shared/dynamicMarketResearch.js';

const asOf='2026-10-12T16:00:00Z';
const base=(market,region,question,signals=['demand','risk'])=>[
 '--market',market,'--region',region,'--question',question,
 '--signals',signals.join(','),'--as-of',asOf,
 '--lookback-days','60','--max-sources','5',
];
const command=fileURLToPath(new URL('../scripts/dynamic-market-research.mjs',import.meta.url));

test('runtime market and region change the research queries without code edits',()=>{
 const a=parseDynamicResearchArgs(base('Battery recycling','European Union',
  'What is changing demand and regulation?'));
 const b=parseDynamicResearchArgs(base('Hospital equipment','South Asia',
  'Which supply and cost trends require verification?',['supply','cost','risk']));
 const first=prepareDynamicResearch({...a,cards:[]});
 const second=prepareDynamicResearch({...b,cards:[]});
 assert.equal(first.brief.research.market,'Battery recycling');
 assert.equal(second.brief.research.market,'Hospital equipment');
 assert.equal(first.queries.length,3);
 assert.equal(second.queries.length,4);
 assert.match(first.queries[0].suggestedQuery,/"Battery recycling" "European Union"/);
 assert.match(second.queries[0].suggestedQuery,/"Hospital equipment" "South Asia"/);
 assert.ok(first.queries.some(q=>q.id==='counter_evidence'));
 assert.ok(first.queries.every(q=>q.executed===false&&q.approvedSourceIds.length===0));
 assert.ok(first.queries.every(q=>q.suggestedQuery.includes(' after:2026-08-13')));
 assert.equal(first.brief.coverage.cards,0);
 assert.equal(second.brief.coverage.cards,0);
 assert.equal(first.sourceSearchExecuted,false);
 assert.equal(first.eligibleAutomatedSources,0);
 assert.equal(first.networkRequests,0);
 assert.equal(first.cloudflareWrites,0);
 assert.equal(first.modelCalls,0);
 assert.equal(first.publicationEligible,false);
});

test('CLI renders a useful subject-specific non-executing search plan',()=>{
 const cli=spawnSync(process.execPath,[command,...base('Medical logistics','India',
  'How are supply disruptions changing the market?',['supply','risk'])],{encoding:'utf8'});
 assert.equal(cli.status,0,cli.stderr);
 assert.match(cli.stdout,/Runtime-selected market:.*Medical logistics/);
 assert.match(cli.stdout,/Runtime-selected region:.*India/);
 assert.match(cli.stdout,/"Medical logistics" "India"/);
 assert.match(cli.stdout,/SEARCH PLAN ONLY/);
 assert.match(cli.stdout,/NOT READY/);
 assert.match(cli.stdout,/Cards: 0/);
 assert.doesNotMatch(cli.stdout,/Precision manufacturing equipment/);
 assert.equal(cli.stderr,'');
});

test('manual source-notes file can be used with any compatible research request',()=>{
 const file=fileURLToPath(new URL('../examples/dynamic-notes-example.v1.json',import.meta.url));
 const cards=JSON.parse(readFileSync(file,'utf8'));
 const opts=parseDynamicResearchArgs(base('Battery reuse','Europe',
  'What primary sources should we verify about reuse?'));
 const packet=prepareDynamicResearch({...opts,cards});
 assert.equal(packet.brief.coverage.cards,1);
 assert.equal(packet.brief.cards[0].polarity,'context_only');
 assert.equal(packet.brief.decisionReady,false);
 assert.match(renderDynamicResearch(packet),/Example offline operator note/);
 const cli=spawnSync(process.execPath,[command,...base('Battery reuse','Europe',
  'What primary sources should we verify about reuse?'),
  '--cards-file',file],{encoding:'utf8'});
 assert.equal(cli.status,0,cli.stderr);
 assert.match(cli.stdout,/Cards: 1/);
});

test('invalid and missing request fields never fall back to a hardcoded industry',()=>{
 for(const args of [
  [],['--question','Market outlook request'],
  [...base('Testing market','Region A','What should we investigate?'),'--bogus','yes'],
  [...base('Testing market','Region A','What should we investigate?'),'--market','Override'],
  [...base('Testing market','Region A','What should we investigate?').slice(0,-1)],
  base('Testing market','Region A','What should we investigate?',['unknown']),
  base('Testing market','Region A','Too short'),
  base('Testing market','Region A','What should we investigate?').map(x=>x==='60'?'0':x),
  base('<script>Test</script>','Region A','What should we investigate?'),
 ]){
  assert.throws(()=>parseDynamicResearchArgs(args),TypeError,JSON.stringify(args));
 }
 const rejected=spawnSync(process.execPath,[command,'--market','Battery market'],
  {encoding:'utf8'});
 assert.notEqual(rejected.status,0);
 assert.match(rejected.stderr,/required/);
 assert.equal(rejected.stdout,'');
});

test('notes outside the allowed source, signal, or publication gates fail closed',()=>{
 const cards=JSON.parse(readFileSync(new URL('../examples/dynamic-notes-example.v1.json',import.meta.url),'utf8'));
 const opts=parseDynamicResearchArgs(base('Battery reuse','Europe',
   'Which research notes need more verification?'));
 for(const override of [
  {sourceId:'source_test_demo'},{signalType:'policy'},
  {polarity:'supports'},{url:'http://www.example.com/research/a'},
  {note:'claimed verified findings without review',verified:true},
 ]){
  assert.throws(()=>prepareDynamicResearch({...opts,
   cards:[{...cards[0],...override}]}),TypeError);
 }
});

test('new module and CLI do not invoke networks, Workers, AI or production D1',()=>{
 const module=readFileSync(new URL('../shared/dynamicMarketResearch.js',import.meta.url),'utf8');
 const cli=readFileSync(new URL('../scripts/dynamic-market-research.mjs',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 for(const code of [module,cli]){
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
 assert.equal(collector.includes('status: 404'),true);
 const first=prepareDynamicResearch(parseDynamicResearchArgs(base('Demo market',
  'Example region','What questions matter for this research?')));
 assert.throws(()=>renderDynamicResearch({...first,sourceSearchExecuted:true}),TypeError);
});


test('runtime accepts an optional persistent term-memory filename',()=>{
 const params=parseDynamicResearchArgs([...base('Automotive','USA',
  'Where are potential opportunities in automotive technology?',
  ['demand','technology','risk']), '--memory-file','chuck-term-memory.json']);
 assert.equal(params.memoryFile,'chuck-term-memory.json');
 const independent=parseDynamicResearchArgs(base('Automotive','USA',
  'Where are potential opportunities in automotive technology?'));
 assert.equal(independent.memoryFile,null);
});
