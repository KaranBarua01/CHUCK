// Build 06B.3E: one OFFLINE path from pre-supplied response to D1 SQL plan.
// No outbound HTTP, D1 database binding, Worker route, AI or live collection.
// Rejects REAL sources; only fictional .example.org fixtures may be staged.
import {readBoundedOfflinePilotResponse} from './offlineResponseGate.js';
import {inspectOfflineRssStructure} from './offlineRssStructureGuard.js';
import {normalizeOfflineRssFixture} from './rssFixtureReader.js';
import {planOfflineRssDocumentIngestion} from './offlineDocumentIngestion.js';

const FIXTURE_ID=/^source_test_[a-z0-9_]{3,45}$/;
const FIXTURE_HOST=/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.example\.org$/;

export async function planOfflineResponseToD1Documents({
  response,sourceRow,capturedAt,now,timeoutMs=4000,
}={}){
  // Check source identity BEFORE opening a stream. The real candidate
  // cannot be smuggled in by disguising a fake online Response object.
  if(!sourceRow||typeof sourceRow!=='object'||Array.isArray(sourceRow)||
     !FIXTURE_ID.test(sourceRow.source_id??'')||
     !FIXTURE_HOST.test(sourceRow.hostname??'')||
     sourceRow.enabled!==0||sourceRow.review_status!=='pending'||
     sourceRow.max_pages_per_day!==0||
     typeof sourceRow.seed_url!=='string'||
     !sourceRow.seed_url.startsWith('https://'+sourceRow.hostname+'/'))
    throw new TypeError('Only disabled fictional test source records are accepted');

  const read=await readBoundedOfflinePilotResponse(response,{
    expectedUrl:sourceRow.seed_url,timeoutMs,
  });
  const structure=inspectOfflineRssStructure({chunks:read.chunks});
  const headers={'content-type':response.headers.get('content-type')};
  const length=response.headers.get('content-length');
  if(length!==null)headers['content-length']=length;
  const normalized=await normalizeOfflineRssFixture({
    chunks:read.chunks,headers,status:response.status,
    feedUrl:sourceRow.seed_url,hostname:sourceRow.hostname,
    sourceId:sourceRow.source_id,publisher:sourceRow.organization,
    capturedAt,
  });
  if(normalized.totalItems!==structure.itemCount||normalized.bytesRead!==read.bytesRead)
    throw new TypeError('RSS parser and structural guard disagreed');
  const plan=await planOfflineRssDocumentIngestion(normalized,sourceRow,{now});
  return Object.freeze({
    mode:'offline_guarded_response_to_d1_plan',
    structure,readBytes:read.bytesRead,
    totalItems:normalized.totalItems,
    rejected:normalized.rejected,
    stagedRecords:plan.submittedDocuments,
    plan,
    remoteD1Tested:false,productionParserApproved:false,
    realPublisherRightsVerified:false,
    externalNetworkRequests:0,remoteD1Writes:0,
    canCollectNow:false,canDeploy:false,createsEvidence:false,
  });
}
