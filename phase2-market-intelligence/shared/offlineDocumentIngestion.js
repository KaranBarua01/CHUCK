// Chuck Part 2 Build 05: D1-compatible document INSERT plans for OFFLINE
// RSS fixture metadata. This module is PURE: no D1 binding, no fetch,
// no Worker handler, no live migration, and no AI/evidence generation.
// Execute resulting SQL only in the isolated local SQLite tests for now.
export const OFFLINE_DOCUMENT_LIMITS=Object.freeze({
  maxDocumentsPerBatch:20,
  maxTitleCharacters:240,
  maxUrlCharacters:2048,
  status:'fixture_unverified',
});
const SOURCE=/^source_[a-z0-9_]{3,48}$/;
const HEX=/^[a-f0-9]{64}$/;
const STRICT_UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const RESTRICTED_QUERY=/^(?:token|access_token|api_key|apikey|key|auth|authorization|secret|password)$/i;
const KEYS=Object.freeze([
  'sourceId','publisher','feedUrl','title','canonicalUrl','urlHash',
  'publishedAt','capturedAt','status','manualReviewRequired','publicationEligible',
]);
const SQL="INSERT INTO chmi_documents "+
  "(document_id,source_id,canonical_url,url_hash,title,published_at,"+
  "captured_at,status,content_hash,metadata_json) "+
  "VALUES (?,?,?,?,?,?,?,'fixture_unverified',NULL,?) "+
  "ON CONFLICT(source_id,url_hash) DO NOTHING";

function exactKeys(obj,keys){
  return obj && typeof obj==='object' && !Array.isArray(obj) &&
    Object.keys(obj).length===keys.length &&
    Object.keys(obj).every(k=>keys.includes(k));
}
function utcMs(value){
  if(typeof value!=='string'||!STRICT_UTC.test(value))return null;
  const n=Date.parse(value);
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,19)===value.slice(0,19)?n:null;
}
function validFixtureHost(host){
  return typeof host==='string' && host===host.toLowerCase() &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) &&
    !['.localhost','.local','.internal','.onion','.test','.invalid'].some(s=>host.endsWith(s)) &&
    !/^\d+(?:\.\d+){3}$/.test(host) && !host.includes(':') &&
    host.split('.').every(label=>label.length<=63&&!label.startsWith('-')&&!label.endsWith('-'));
}
function exactUrl(value,host){
  if(typeof value!=='string'||value.length>OFFLINE_DOCUMENT_LIMITS.maxUrlCharacters||
     !value.startsWith('https://')||typeof host!=='string')return false;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.hostname!==host||u.toString()!==value||
       u.username||u.password||u.port||u.hash||
       /%(?:00|2e|2f|5c)/i.test(u.pathname)||
       [...u.searchParams.keys()].some(k=>RESTRICTED_QUERY.test(k)))return false;
    return true;
  }catch{return false;}
}
async function sha(value){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
}

/**
 * Treat all input as untrusted, even a normalized fixture object.
 * Plan contains executable SQL but THIS FUNCTION NEVER EXECUTES IT.
 *
 * A pending, disabled TEST fixture source is required, preventing
 * accidental claims that a real approved publisher has been ingested.
 * All generated rows are fixture_unverified; evidence is never created.
 */
export async function planOfflineRssDocumentIngestion(normalized,sourceRow,{
  now,
}={}){
  const referenceTime=utcMs(now);
  if(referenceTime===null)throw new TypeError('Explicit strict UTC fixture clock required');
  if(!normalized||typeof normalized!=='object'||Array.isArray(normalized)||
     normalized.mode!=='offline_fixture_only'||
     normalized.feedType!=='rss_2_0'||normalized.networkRequests!==0||
     normalized.cloudflareWrites!==0||normalized.collectionEnabled!==false||
     normalized.analysisEnabled!==false||!Array.isArray(normalized.records)||
     normalized.records.length>OFFLINE_DOCUMENT_LIMITS.maxDocumentsPerBatch||
     !Number.isSafeInteger(normalized.totalItems)||normalized.totalItems<0||
     normalized.totalItems>20||normalized.records.length>normalized.totalItems)
    throw new TypeError('Only bounded, offline, unverified RSS fixture results are accepted');

  if(!sourceRow||typeof sourceRow!=='object'||Array.isArray(sourceRow)||
     !SOURCE.test(sourceRow.source_id??'')||sourceRow.source_id!==normalized.sourceId||
     !validFixtureHost(sourceRow.hostname)||
     !exactUrl(normalized.feedUrl,sourceRow.hostname)||
     sourceRow.seed_url!==normalized.feedUrl||
     typeof sourceRow.organization!=='string'||
     sourceRow.organization.length<3||sourceRow.organization.length>160||
     sourceRow.organization!==sourceRow.organization.trim()||
     sourceRow.enabled!==0||sourceRow.review_status!=='pending'||
     sourceRow.max_pages_per_day!==0)
    throw new TypeError('A matching, pending and disabled local fixture source is mandatory');

  let methods;
  try{methods=JSON.parse(sourceRow.allowed_methods_json);}
  catch{throw new TypeError('Invalid source methods');}
  if(!Array.isArray(methods)||!methods.includes('rss'))
    throw new TypeError('RSS fixture method is not permitted in source record');

  const statements=[],documentIds=[],seen=new Set();
  for(const record of normalized.records){
    if(!exactKeys(record,KEYS)||
       record.sourceId!==sourceRow.source_id||
       record.publisher!==sourceRow.organization||
       record.feedUrl!==normalized.feedUrl||
       typeof record.title!=='string'||record.title!==record.title.trim()||
       record.title.length<3||record.title.length>OFFLINE_DOCUMENT_LIMITS.maxTitleCharacters||
       /[\u0000-\u001f\u007f<>]/.test(record.title)||
       !exactUrl(record.canonicalUrl,sourceRow.hostname)||
       typeof record.urlHash!=='string'||!HEX.test(record.urlHash)||
       record.status!=='unverified'||record.manualReviewRequired!==true||
       record.publicationEligible!==false)
      throw new TypeError('Forged or unsafe offline article metadata');

    const capture=utcMs(record.capturedAt);
    const published=record.publishedAt===null?null:utcMs(record.publishedAt);
    if(capture===null||capture>referenceTime+300000||
       (record.publishedAt!==null&&(published===null||published>capture)))
      throw new TypeError('Invalid article publication or capture timestamp');
    const expected=await sha(record.canonicalUrl);
    if(expected!==record.urlHash)throw new TypeError('Article URL digest does not match canonical URL');
    if(seen.has(expected))throw new TypeError('Duplicate URLs in a supposedly normalized feed');
    seen.add(expected);

    const documentId='doc_'+await sha(sourceRow.source_id+'\n'+record.canonicalUrl);
    const metadata=JSON.stringify({
      fixtureOnly:true,sourceFeedUrl:normalized.feedUrl,
      publisher:record.publisher,contentAvailability:'metadata_only',
      manualReviewRequired:true,publicationEligible:false,
    });
    const bindings=Object.freeze([
      documentId,sourceRow.source_id,record.canonicalUrl,
      record.urlHash,record.title,record.publishedAt,
      record.capturedAt,metadata,
    ]);
    documentIds.push(documentId);
    statements.push(Object.freeze({sql:SQL,bindings}));
  }
  return Object.freeze({
    mode:'offline_d1_document_plan',
    sourceId:sourceRow.source_id,
    submittedDocuments:statements.length,
    documentIds:Object.freeze(documentIds),
    statements:Object.freeze(statements),
    realDatabaseWrites:0,networkRequests:0,
    createsEvidence:false,createsObservations:false,
    productionAuthorized:false,
  });
}
