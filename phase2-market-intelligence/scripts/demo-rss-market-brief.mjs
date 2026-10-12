#!/usr/bin/env node
// Offline RSS -> bounded parser -> document SQL plan -> market brief.
// The fixture is FICTIONAL. SQL is never executed; nothing is fetched.
import {readFileSync} from 'node:fs';
import {planOfflineResponseToD1Documents} from '../shared/offlineRssPipeline.js';
import {normalizeSignal} from '../shared/taxonomy.js';
import {buildOfflineMarketBrief,renderOfflineMarketBrief,BRIEF_MODE}
 from '../shared/offlineMarketBrief.js';

const source={
 source_id:'source_test_market',organization:'Fictional Market Office',
 hostname:'statistics.example.org',seed_url:'https://statistics.example.org/feed.xml',
 source_class:'official_statistics',allowed_methods_json:'["rss"]',
 enabled:0,review_status:'pending',max_pages_per_day:0,
};
const xml=readFileSync(new URL('../tests/fixtures/market-sample.rss.xml',import.meta.url));
const response={
 status:200,redirected:false,url:source.seed_url,
 headers:new Headers({'content-type':'application/rss+xml; charset=utf-8',
  'content-length':String(xml.byteLength)}),
 body:new ReadableStream({start(controller){
  controller.enqueue(new Uint8Array(xml));
  controller.close();
 }}),
};
const integrated=await planOfflineResponseToD1Documents({
 response,sourceRow:source,capturedAt:'2026-10-09T12:00:00Z',
 now:'2026-10-09T12:15:00Z',
});
if(integrated.plan.submittedDocuments!==2||
   integrated.remoteD1Writes!==0||integrated.externalNetworkRequests!==0||
   integrated.createsEvidence!==false||integrated.canCollectNow!==false)
 throw new Error('Offline RSS planner crossed a safety boundary');

const cards=integrated.plan.statements.map(({bindings})=>{
 if(bindings.length!==8||bindings[1]!==source.source_id)
   throw new TypeError('Unexpected offline D1 document plan');
 const [documentId,sourceId,url,digest,title,publishedAt,capturedAt,metadata]=bindings;
 if(typeof documentId!=='string'||typeof digest!=='string'||
    JSON.parse(metadata).fixtureOnly!==true)
   throw new TypeError('Only fictional unverified metadata is allowed');
 const suggested=normalizeSignal(title).signalTypes;
 const signalType=['demand','capacity','confidence_context']
   .find(x=>suggested.includes(x))??'confidence_context';
 return {sourceId,publisher:source.organization,url,title,publishedAt,capturedAt,
  signalType,polarity:'context_only',note:null};
});
const brief=buildOfflineMarketBrief({
 version:BRIEF_MODE,origin:'fictional_demo',asOf:'2026-10-12T16:00:00Z',
 research:{
  market:'Precision manufacturing equipment',region:'United States',
  question:'What unverified manufacturing headlines should be checked before concluding anything?',
  lookbackDays:90,signalTypes:['demand','capacity','confidence_context'],
  maxSources:1,
 },cards,
});
process.stdout.write(renderOfflineMarketBrief(brief));
