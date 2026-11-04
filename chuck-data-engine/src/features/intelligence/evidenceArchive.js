// DATA_COLLECTION_CB: lossless Bremer-only meeting evidence archive.
// R2 retains full original Slack objects and revisions. D1 stores source
// indexes, line offsets, and completeness, never a 320-character excerpt.
import { parseParent, meetingType } from './circleback.js';
import { matchIntelClient } from './clientScope.js';
import { intelDb, meetingId, sha256 } from './store.js';

export const CB_ARCHIVE_TABLES = Object.freeze([
  'intel_cb_meetings', 'intel_cb_message_versions', 'intel_cb_blocks', 'intel_cb_runs'
]);
export const CB_ARCHIVE_PREFIX = 'circleback/meetings/messages/';
const CHANNEL = 'C0BMTE5G97D';
const SENDER = 'U0B4Q20EP71';
const SENDER_BOT = 'B0B5ZPWUCBS';
// Database schema was deployed with expires_at NOT NULL. A zero sentinel
// means archival preservation until an explicit, authorized removal.
const NO_AUTOMATIC_EXPIRY = 0;
const MAX_PAGES = 200;
const MAX_MESSAGES = 10000;
const TS = /^\d{9,13}\.\d{1,9}$/;
const INTERNAL_TITLE = /\b(?:internal|leadership|executive|payroll|human resources|people ops|recruiting|staff meeting|employee review|finance review|team meeting)\b/i;
const prep = (db, sql, ...args) => db.prepare(sql).bind(...args);
const enabled = env => String(env?.CHUCK_INTEL_ENABLED || '') === 'true' &&
  String(env?.CHUCK_CB_EVIDENCE_ENABLED || '') === 'true';

function archiveBucket(env) {
  if (!env?.CHUCK_CB_ARCHIVE?.put || !env.CHUCK_CB_ARCHIVE?.list ||
      !env.CHUCK_CB_ARCHIVE?.delete || !env.CHUCK_CB_ARCHIVE?.head)
    throw new Error('CIRCLEBACK_R2_ARCHIVE_UNAVAILABLE');
  return env.CHUCK_CB_ARCHIVE;
}
function requirePilot(env,{manualPilot=false}={}) {
  // The manual pilot is the only sanctioned exception to global ingestion flags.
  // It is reachable only via the bridge-authenticated Data Engine route called
  // by Automation's separate operator-bearer route.
  if (manualPilot) {
    if (String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true' ||
        String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
      throw new Error('CIRCLEBACK_PILOT_REQUIRES_GLOBAL_INGESTION_OFF');
  } else if (!enabled(env)) {
    throw new Error('CIRCLEBACK_EVIDENCE_DISABLED');
  }
  archiveBucket(env);
  intelDb(env);
}
function validIdentity(input) {
  const workspaceId = String(input?.workspaceId || '');
  const channelId = String(input?.channelId || '');
  const rootTs = String(input?.rootTs || '');
  if (!/^T[A-Z0-9]+$/.test(workspaceId) || channelId !== CHANNEL || !TS.test(rootTs))
    throw new Error('CIRCLEBACK_EVIDENCE_IDENTITY_INVALID');
  return {workspaceId, channelId, rootTs};
}
function slackUrl(channelId, messageTs, rootTs) {
  return 'https://slack.com/archives/' + channelId + '/p' +
    messageTs.replace('.', '') + '?thread_ts=' + encodeURIComponent(rootTs);
}
function senderApproved(msg) {
  return String(msg?.user || '') === SENDER ||
    (!msg?.user && String(msg?.bot_id || '') === SENDER_BOT);
}

export function eligibilityForBremerPilot(parent, rootTs) {
  if (!parent || String(parent.ts || '') !== rootTs || !senderApproved(parent))
    return {eligible:false, reason:'sender-or-parent-not-approved'};
  const meta = parseParent(parent.text);
  if (!meta) return {eligible:false, reason:'not-circleback-meeting'};
  if (INTERNAL_TITLE.test(meta.title)) return {eligible:false, reason:'internal-meeting-excluded'};
  // Never inherit expanded client allowlists from other intelligence features.
  if (matchIntelClient(meta.title, {}) !== 'bremer')
    return {eligible:false, reason:'outside-bremer-pilot'};
  return {eligible:true, meta};
}

// Full text stays in R2; these zero-loss line descriptors reference its exact
// UTF-16 offsets. Blank lines, speaker names, nested bullets and narrative stay.
export function indexMessageLines(text) {
  const raw = String(text || '');
  const lines = raw.split('\n'), blocks = [];
  let offset = 0, section = '';
  for (let i = 0; i < lines.length; i++) {
    const value = lines[i], trimmed = value.trim();
    const heading = /^\*{1,2}([^*]{1,160})\*{1,2}$/.exec(trimmed);
    if (heading) section = heading[1].trim();
    const indent = (value.match(/^[ \t]*/) || [''])[0].replace(/\t/g,'    ').length;
    const kind = !trimmed ? 'blank' : heading ? 'heading' :
      /^(?:[•*-]|\d+[.)])\s+/.test(trimmed) ? 'bullet' :
      /^.{1,110}:\s+\*[^*\r\n]+\*/.test(trimmed) ? 'assignment' :
      /^>/.test(trimmed) ? 'quote' : 'paragraph';
    blocks.push({
      lineNumber:i,kind,depth:Math.floor(indent / 2),section,
      startOffset:offset,endOffset:offset + value.length
    });
    offset += value.length + (i < lines.length - 1 ? 1 : 0);
  }
  return blocks;
}

async function slackApi(env, params, fetchImpl) {
  const token = String(env.SLACK_BOT_TOKEN || '');
  if (!token) throw new Error('CIRCLEBACK_SLACK_BOT_TOKEN_REQUIRED');
  const url = new URL('https://slack.com/api/conversations.replies');
  for (const [key,value] of Object.entries(params)) if (value) url.searchParams.set(key,String(value));
  const response = await fetchImpl(url.toString(), {
    method:'GET',headers:{authorization:'Bearer ' + token}
  });
  if (response.status === 429) {
    const error = new Error('CIRCLEBACK_SLACK_RATE_LIMIT');
    error.retryAfterSeconds = Math.max(60, Number(response.headers.get('retry-after') || 60));
    throw error;
  }
  if (!response.ok) throw new Error('CIRCLEBACK_SLACK_HTTP_' + response.status);
  const body = await response.json();
  if (!body.ok) throw new Error('CIRCLEBACK_SLACK_' + String(body.error || 'unknown').replace(/[^a-z0-9_]/gi,''));
  return body;
}

// Fingerprint v2: Slack rotates `blocks[].block_id` across otherwise identical
// conversations.replies reads. Remove ONLY that transient top-level block
// identifier from a deep cloned, sorted hash input. Preserve the original
// unmodified Slack object (including every block_id) when writing to R2.
export const CB_FINGERPRINT_VERSION = 'cb-source-v2-stable-block-ids';

function stableJsonCopy(value) {
  if (Array.isArray(value)) return value.map(stableJsonCopy);
  if (value!==null && typeof value==='object')
    return Object.fromEntries(Object.keys(value).sort()
      .map(key=>[key,stableJsonCopy(value[key])]));
  return value;
}

export function canonicalSlackMessageForHash(raw) {
  const normalized=stableJsonCopy(raw);
  if (Array.isArray(normalized?.blocks)) {
    for (const block of normalized.blocks) {
      if (block && typeof block==='object' && !Array.isArray(block))
        delete block.block_id;
    }
  }
  return normalized;
}

export function canonicalSlackThreadForHash(messages) {
  return JSON.stringify(messages.map(canonicalSlackMessageForHash));
}

export async function sourceThreadFingerprint(messages) {
  return sha256(CB_FINGERPRINT_VERSION+'\\n'+canonicalSlackThreadForHash(messages));
}
export async function sourceMessageFingerprint(raw) {
  return sha256(CB_FINGERPRINT_VERSION+'\\n'+JSON.stringify(canonicalSlackMessageForHash(raw)));
}

export async function fetchBremerSourceThread(env, identity, {fetchImpl = fetch} = {}) {
  const messages = new Map();
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await slackApi(env, {
      channel:identity.channelId,ts:identity.rootTs,limit:100,cursor
    },fetchImpl);
    if (!Array.isArray(body.messages)) throw new Error('CIRCLEBACK_INVALID_SLACK_PAGE');
    for (const raw of body.messages) {
      const ts = String(raw?.ts || '');
      if (!TS.test(ts)) throw new Error('CIRCLEBACK_MESSAGE_ID_MISSING');
      // CHUCK's own receipt is operational metadata, not meeting evidence.
      // Never let an acknowledgement create a fake source revision.
      const ourBot=String(env.CHUCK_SLACK_BOT_USER_ID||'');
      if (ourBot && String(raw.user||'')===ourBot &&
        /^(?:CHUCK: Circleback summary received and archived|CHUCK Market Intelligence: processed and saved to DB)/.test(String(raw.text||'')) &&
        /(?:Meeting ID|Intelligence ID): cb_[a-f0-9]{40}/.test(String(raw.text||''))) continue;
      const previous = messages.get(ts);
      if (previous && JSON.stringify(canonicalSlackMessageForHash(previous)) !== JSON.stringify(canonicalSlackMessageForHash(raw)))
        throw new Error('CIRCLEBACK_CONFLICTING_DUPLICATE_MESSAGE');
      messages.set(ts,raw);
      if (messages.size > MAX_MESSAGES) throw new Error('CIRCLEBACK_THREAD_LIMIT_REQUIRES_REVIEW');
    }
    const next = String(body.response_metadata?.next_cursor || '');
    if (!body.has_more && !next) {
      if (!messages.has(identity.rootTs)) throw new Error('CIRCLEBACK_PARENT_NOT_RETURNED');
      return [...messages.values()].sort((a,b)=>Number(a.ts)-Number(b.ts));
    }
    if (!next || next === cursor) throw new Error('CIRCLEBACK_THREAD_INCOMPLETE');
    cursor = next;
  }
  throw new Error('CIRCLEBACK_THREAD_PAGE_LIMIT_REQUIRES_REVIEW');
}

export async function inspectBremerArchive(env) {
  const expected = [...CB_ARCHIVE_TABLES];
  const report = {
    ok:false,archiveBound:!!env?.CHUCK_CB_ARCHIVE,archiveReadable:false,
    databaseBound:!!env?.CHUCK_INTEL_DB,schemaReady:false,
    archiveRetentionPolicy:'manual-no-expiry',
    ingestionEnabled:enabled(env),missingTables:expected
  };
  if (!report.archiveBound || !report.databaseBound) return report;
  try {
    await env.CHUCK_CB_ARCHIVE.list({prefix:CB_ARCHIVE_PREFIX,limit:1});
    report.archiveReadable = true;
    const db = intelDb(env);
    const placeholders = expected.map(()=>'?').join(',');
    const rows = await prep(db,
      'SELECT name FROM sqlite_master WHERE type=? AND name IN ('+placeholders+')',
      'table',...expected).all();
    const found = new Set((rows.results || []).map(r=>r.name));
    report.missingTables = expected.filter(name=>!found.has(name));
    report.schemaReady = report.missingTables.length === 0;
    report.ok = report.archiveReadable && report.schemaReady;
  } catch {
    report.error='CIRCLEBACK_ARCHIVE_READINESS_FAILED';
  }
  return report;
}

async function deleteR2Prefix(bucket, prefix) {
  // Restart at first page after each delete, so deletion cannot skip keys.
  for (let page = 0; page < 200; page++) {
    const listing = await bucket.list({prefix,limit:1000});
    const keys = (listing.objects || []).map(obj=>obj.key);
    if (!keys.length) return;
    await bucket.delete(keys);
  }
  throw new Error('CIRCLEBACK_ARCHIVE_PURGE_INCOMPLETE');
}
async function deleteR2Meeting(bucket,id) {
  // Source removal is also authorization revocation for derivatives.
  await deleteR2Prefix(bucket,CB_ARCHIVE_PREFIX+id+'/');
  await deleteR2Prefix(bucket,'intelligence/v1/bremer/'+id+'/');
  // A revoked source invalidates ALL Bremer connected snapshots and history.
  await deleteR2Prefix(bucket,'intelligence/connected/v1/bremer/');
  await deleteR2Prefix(bucket,'intelligence/strategy/v1/bremer/');
}

export async function removeBremerArchive(env,input) {
  requirePilot(env);
  const {workspaceId,channelId,rootTs} = validIdentity(input);
  const db = intelDb(env);
  const id = await meetingId(workspaceId,channelId,rootTs);
  const existing = await prep(db,'SELECT id FROM intel_cb_meetings WHERE id=?',id).first();
  if (!existing) {
    // A failed D1 transaction can leave derived objects behind.
    await deleteR2Prefix(archiveBucket(env),'intelligence/v1/bremer/'+id+'/');
    await deleteR2Prefix(archiveBucket(env),'intelligence/connected/v1/bremer/');
    await deleteR2Prefix(archiveBucket(env),'intelligence/strategy/v1/bremer/');
    return {ok:true,status:'no-record'};
  }
  await deleteR2Meeting(archiveBucket(env),id);
  await db.batch([
    prep(db,'DELETE FROM intel_cb_blocks WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_cb_message_versions WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_cb_runs WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_cb_meetings WHERE id=?',id)
  ]);
  return {ok:true,status:'removed',meetingId:id};
}

// Structural, value-free diagnostic. Compare raw Slack JSON without returning
// source message bodies or any field values. A raw hash can change even when
// semantic JSON is identical (e.g., object key ordering).
export function compareSlackSnapshotFields(first,second) {
  const changedFieldPaths=[];
  let changedFieldCount=0;
  const maxReported=40, maxDiffs=400;
  const hasOwn=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
  const field=key=>/^[A-Za-z_][A-Za-z0-9_]{0,45}$/.test(key)
    ? '.'+key : '.[dynamic-key]';
  const record=path=>{
    changedFieldCount++;
    if(changedFieldPaths.length<maxReported) changedFieldPaths.push(path);
  };
  const walk=(a,b,path,depth)=>{
    if (Object.is(a,b) || changedFieldCount>=maxDiffs) return;
    if (depth>32){record(path);return;}
    if(Array.isArray(a)&&Array.isArray(b)){
      if(a.length!==b.length) record(path+'.length');
      for(let i=0;i<Math.min(a.length,b.length);i++)
        walk(a[i],b[i],path+'['+i+']',depth+1);
      return;
    }
    if(a!==null && b!==null && typeof a==='object' && typeof b==='object' &&
       !Array.isArray(a) && !Array.isArray(b)){
      const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
      for(const key of keys){
        if(changedFieldCount>=maxDiffs) break;
        if(!hasOwn(a,key)||!hasOwn(b,key))record(path+field(key));
        else walk(a[key],b[key],path+field(key),depth+1);
      }
      return;
    }
    record(path);
  };
  walk(first,second,'messages',0);
  return {
    changedFieldCount,
    changedFieldPaths,
    changedFieldPathsTruncated:changedFieldCount>=maxReported,
    comparisonLimitReached:changedFieldCount>=maxDiffs
  };
}

// Requires global ingestion OFF, reads the same approved thread twice.
// Nothing is written to D1, R2, Slack or logs; values are never returned.
export async function diagnoseBremerPilotFingerprint(env,input,{fetchImpl=fetch}={}) {
  requirePilot(env,{manualPilot:true});
  const identity=validIdentity(input);
  const before=await fetchBremerSourceThread(env,identity,{fetchImpl});
  const after=await fetchBremerSourceThread(env,identity,{fetchImpl});
  for(const messages of [before,after]){
    const decision=eligibilityForBremerPilot(messages.find(m=>String(m.ts)===identity.rootTs),identity.rootTs);
    if(!decision.eligible)
      return {ok:true,status:'skipped',reason:decision.reason};
  }
  const firstRaw=JSON.stringify(before),secondRaw=JSON.stringify(after);
  const firstBytes=new TextEncoder().encode(firstRaw).byteLength;
  const secondBytes=new TextEncoder().encode(secondRaw).byteLength;
  // Keep diagnostics bounded, even if the original archival paths support
  // much larger histories. Never return raw payloads, titles or text.
  if(before.length>100 || after.length>100 || firstBytes>1000000 || secondBytes>1000000)
    throw new Error('CIRCLEBACK_PILOT_DIAGNOSTIC_LIMIT_REQUIRES_REVIEW');
  const [firstHash,secondHash]=await Promise.all([sha256(firstRaw),sha256(secondRaw)]);
  const [firstContentHash,secondContentHash]=await Promise.all([
    sourceThreadFingerprint(before),sourceThreadFingerprint(after)
  ]);
  const diff=compareSlackSnapshotFields(before,after);
  const bodyTextMatches=before.length===after.length&&before.every((m,i)=>
    m.ts===after[i]?.ts && m.text===after[i]?.text);
  return {ok:true,status:'diagnostic',clientId:'bremer',
    sourceMessages:before.length,
    firstBytes,secondBytes,firstHash,secondHash,
    rawHashesMatch:firstHash===secondHash,
    contentHashesMatch:firstContentHash===secondContentHash,
    firstContentHash,secondContentHash,
    fingerprintVersion:CB_FINGERPRINT_VERSION,
    bodyTextMatches,
    ...diff
  };
}

// Operator preview fetches the *entire* source thread but stores nothing.
// Hash binds the subsequent explicit collection to precisely this snapshot.
export async function previewBremerPilot(env,input,{fetchImpl=fetch}={}) {
  requirePilot(env,{manualPilot:true});
  const identity=validIdentity(input);
  const messages=await fetchBremerSourceThread(env,identity,{fetchImpl});
  const decision=eligibilityForBremerPilot(messages.find(m=>String(m.ts)===identity.rootTs),identity.rootTs);
  if (!decision.eligible)
    return {ok:true,status:'skipped',reason:decision.reason,sourceMessages:messages.length};
  const sourceHash=await sourceThreadFingerprint(messages);
  const sourceBytes=new TextEncoder().encode(JSON.stringify(messages)).byteLength;
  return {ok:true,status:'eligible',clientId:'bremer',
    meetingType:meetingType(decision.meta.title),sourceMessages:messages.length,
    sourceBytes,sourceHash,fingerprintVersion:CB_FINGERPRINT_VERSION};
}

export async function collectBremerEvidence(env,input,{fetchImpl=fetch,manualPilot=false}={}) {
  requirePilot(env,{manualPilot});
  const identity = validIdentity(input);
  // Preserve historical sources too; the existing D1 expires_at field is
  // a schema-compatibility sentinel, never a scheduled delete trigger.
  const expiresAt = NO_AUTOMATIC_EXPIRY;
  const messages = await fetchBremerSourceThread(env,identity,{fetchImpl});
  const parent = messages.find(m=>String(m.ts)===identity.rootTs);
  const decision = eligibilityForBremerPilot(parent,identity.rootTs);
  if (!decision.eligible) {
    // A manual pilot is never authorized to remove existing evidence. It only
    // previews or archives a positively allowlisted thread.
    if (manualPilot) return {ok:true,status:'skipped',reason:decision.reason};
    const removed = await removeBremerArchive(env,identity);
    return {ok:true,status:removed.status==='removed'?'source-no-longer-eligible':'skipped',
      reason:decision.reason};
  }

  const {meta} = decision;
  const db = intelDb(env), bucket = archiveBucket(env);
  const id = await meetingId(identity.workspaceId,identity.channelId,identity.rootTs);
  const snapshotHash = await sourceThreadFingerprint(messages);
  if (manualPilot && (String(input?.expectedHash||'')!==snapshotHash ||
      !/^[a-f0-9]{64}$/.test(String(input?.expectedHash||''))))
    throw new Error('CIRCLEBACK_PILOT_SOURCE_CHANGED_OR_NOT_PREVIEWED');
  const previous = await prep(db,'SELECT thread_hash,source_version FROM intel_cb_meetings WHERE id=?',id).first();
  const history = await prep(db,
    'SELECT message_ts,version,content_hash,state,r2_key FROM intel_cb_message_versions WHERE meeting_id=? ORDER BY message_ts,version DESC',
    id).all();
  const latest = new Map();
  for (const row of history.results || []) if (!latest.has(row.message_ts)) latest.set(row.message_ts,row);
  if (previous?.thread_hash === snapshotHash) {
    for (const row of latest.values()) if (row.state==='present' && !await bucket.head(row.r2_key))
      throw new Error('CIRCLEBACK_ARCHIVE_OBJECT_MISSING');
    return {ok:true,status:'unchanged',meetingId:id,clientId:'bremer',sourceMessages:messages.length};
  }

  const now = new Date().toISOString();
  const version = Number(previous?.source_version || 0) + 1;
  const statements = [];
  let blockCount = 0;
  const present = new Set();
  for (const raw of messages) {
    const ts = String(raw.ts);
    present.add(ts);
    const contentHash = await sourceMessageFingerprint(raw);
    const old = latest.get(ts);
    if (old?.state==='present' && old.content_hash===contentHash) {
      if (!await bucket.head(old.r2_key)) throw new Error('CIRCLEBACK_ARCHIVE_OBJECT_MISSING');
      continue;
    }
    const messageVersion = Number(old?.version || 0) + 1;
    const key = CB_ARCHIVE_PREFIX + id + '/' + ts + '/' + contentHash + '.json';
    // Retry overwrites a content-addressed R2 object before atomic D1 commit.
    // No R2 lifecycle must be configured for this prefix. A separate,
    // read-only orphan audit is needed for failed D1 commits.
    await bucket.put(key,JSON.stringify({
      schema:'DATA_COLLECTION_CB/v1',collectedAt:now,
      source:{...identity,sourceUrl:slackUrl(identity.channelId,ts,identity.rootTs)},
      message:raw
    }),{httpMetadata:{contentType:'application/json'}});
    statements.push(prep(db,
      'INSERT INTO intel_cb_message_versions (meeting_id,message_ts,version,content_hash,r2_key,actor_user_id,actor_bot_id,state,source_url,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id,ts,messageVersion,contentHash,key,String(raw.user || ''),String(raw.bot_id || ''),
      'present',slackUrl(identity.channelId,ts,identity.rootTs),now));
    const blocks = indexMessageLines(raw.text || '');
    blockCount += blocks.length;
    for (const block of blocks) statements.push(prep(db,
      'INSERT INTO intel_cb_blocks (meeting_id,message_ts,message_version,line_number,kind,depth,section,start_offset,end_offset) VALUES (?,?,?,?,?,?,?,?,?)',
      id,ts,messageVersion,block.lineNumber,block.kind,block.depth,block.section,block.startOffset,block.endOffset));
  }
  for (const [ts,old] of latest) {
    if (present.has(ts) || old.state==='removed') continue;
    statements.push(prep(db,
      'INSERT INTO intel_cb_message_versions (meeting_id,message_ts,version,content_hash,r2_key,actor_user_id,actor_bot_id,state,source_url,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id,ts,Number(old.version)+1,await sha256('removed:'+ts),'','','','removed',
      slackUrl(identity.channelId,ts,identity.rootTs),now));
  }
  const meetingSql = 'INSERT INTO intel_cb_meetings '+
    '(id,workspace_id,channel_id,root_ts,circleback_id,title,client_id,meeting_type,source_url,thread_hash,source_version,message_count,completeness,collected_at,expires_at) '+
    "VALUES (?,?,?,?,?,?,'bremer',?,?,?,?,?,'complete',?,?) "+
    'ON CONFLICT(id) DO UPDATE SET circleback_id=excluded.circleback_id,'+
    'title=excluded.title,meeting_type=excluded.meeting_type,source_url=excluded.source_url,'+
    'thread_hash=excluded.thread_hash,source_version=intel_cb_meetings.source_version+1,'+
    "message_count=excluded.message_count,completeness='complete',collected_at=excluded.collected_at,"+
    'expires_at=excluded.expires_at';
  statements.unshift(prep(db,meetingSql,id,identity.workspaceId,identity.channelId,identity.rootTs,
    meta.circlebackId,meta.title,meetingType(meta.title),meta.circlebackUrl,snapshotHash,
    version,messages.length,now,expiresAt));
  const jobId = String(input?.jobId || '').slice(0,180);
  if (jobId) statements.push(prep(db,
    'INSERT INTO intel_cb_runs (job_id,meeting_id,run_type,status,message_count,collected_at) VALUES (?,?,?,?,?,?) ON CONFLICT(job_id) DO UPDATE SET status=excluded.status,message_count=excluded.message_count,collected_at=excluded.collected_at',
    jobId,id,manualPilot?'pilot':input.runType==='backfill'?'backfill':'live','complete',messages.length,now));
  await db.batch(statements);
  // On an edit, preserve authorized immutable run history but invalidate
  // all current pointers and uncommitted jobs. A stale job can no longer
  // publish a graph built from a prior source version.
  const connectedPrefix='intelligence/connected/v1/bremer/';
  await deleteR2Prefix(bucket,connectedPrefix+'jobs/');
  await bucket.delete([connectedPrefix+'current.json',connectedPrefix+'manifest.json']);
  // Edited evidence means prior strategy assessments are NO LONGER current.
  // Keep private immutable history for audit, but never serve/promote it
  // against a changed source hash; new pilot must explicitly start again.
  const strategyPrefix='intelligence/strategy/v1/bremer/';
  await deleteR2Prefix(bucket,strategyPrefix+'jobs/');
  await bucket.delete([strategyPrefix+'current.json',strategyPrefix+'manifest.json']);
  return {ok:true,status:previous?'updated':'created',meetingId:id,clientId:'bremer',
    sourceMessages:messages.length,newIndexedLines:blockCount,sourceVersion:version};
}

