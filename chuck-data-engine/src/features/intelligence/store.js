// Internal-only INJ-INT-001 D1 persistence. Raw Slack text is hashed in memory,
// never written to D1, KV, queue payloads, or structured logs.
import { classifyThread } from './circleback.js';

export async function sha256(value) {
  const input = new TextEncoder().encode(String(value));
  const buffer = await crypto.subtle.digest('SHA-256',input);
  return Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
}
export function intelDb(env) {
  if (!env?.CHUCK_INTEL_DB) throw new Error('INTELLIGENCE_DB_UNAVAILABLE');
  return env.CHUCK_INTEL_DB;
}
export async function meetingId(workspaceId, channelId, rootTs) {
  if (!workspaceId || !channelId || !/^\d{9,13}\.\d{1,9}$/.test(String(rootTs))) throw new Error('INVALID_MEETING_IDENTITY');
  return 'cb_' + (await sha256([workspaceId,channelId,rootTs].join(':'))).slice(0,40);
}
function messageUrl(channelId,ts,rootTs) {
  return 'https://slack.com/archives/' + encodeURIComponent(channelId) +
    '/p' + String(ts).replace('.','') + '?thread_ts=' + encodeURIComponent(rootTs);
}
function prep(db,sql,...args) { return db.prepare(sql).bind(...args); }

// Non-mutating health check. Available to authenticated service-binding calls
// even while ingestion is disabled, to verify D1 schema before a live rollout.
export async function inspectCirclebackStorage(env) {
  const expected=['intel_meetings','intel_facts','intel_source_messages','intel_ingest_jobs','intel_sync_cursors','intel_confirmations'];
  const retentionDays=Number(env?.CHUCK_INTEL_RETENTION_DAYS||0);
  const report={
    ok:false,
    databaseBound:!!env?.CHUCK_INTEL_DB,
    schemaReady:false,
    retentionConfigured:Number.isInteger(retentionDays)&&retentionDays>=30&&retentionDays<=3650,
    ingestionEnabled:String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true',
    missingTables:[...expected]
  };
  if(!report.databaseBound)return report;
  try {
    const sql="SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?,?,?,?,?)";
    const response=await env.CHUCK_INTEL_DB.prepare(sql).bind(...expected).all();
    const present=new Set((response?.results||[]).map(row=>String(row.name||'')));
    report.missingTables=expected.filter(name=>!present.has(name));
    report.schemaReady=report.missingTables.length===0;
    report.ok=report.schemaReady&&report.retentionConfigured;
  } catch {
    report.error='INTEL_D1_READ_FAILED';
  }
  return report;
}

export async function saveCirclebackThread(env, payload) {
  const db = intelDb(env);
  const classified = classifyThread({...payload,clientAllowlist:env.CHUCK_INTEL_CLIENTS_JSON||''});
  if (!classified.eligible) {
    // When a previously approved parent is edited or no longer belongs to
    // Bremer, erase stale extracted intelligence rather than leaving it live.
    // Only allowlisted-channel, valid-identity input can trigger this cleanup.
    const revoked=['not-approved-client','not-circleback-parent','sender-not-allowlisted'].includes(classified.reason);
    if (revoked && payload?.channelId==='C0BMTE5G97D' &&
        payload?.workspaceId && /^\d{9,13}\.\d{1,9}$/.test(String(payload?.rootTs||''))) {
      const result=await removeCirclebackMeeting(env,payload);
      if (result.status==='removed') return {ok:true,status:'source-no-longer-eligible',reason:classified.reason,meetingId:result.meetingId};
    }
    return {ok:true,status:'skipped',reason:classified.reason};
  }
  const {meeting,facts,messages} = classified;
  const id = await meetingId(meeting.workspaceId,meeting.channelId,meeting.rootTs);
  const jobId=String(payload.jobId||'').slice(0,180);
  const runType=payload.runType==='backfill'?'backfill':'live';
  const jobSql="INSERT INTO intel_ingest_jobs (job_id,meeting_id,run_type,status,attempts,updated_at) VALUES (?,?,?,'complete',1,CURRENT_TIMESTAMP) ON CONFLICT(job_id) DO UPDATE SET status='complete',attempts=intel_ingest_jobs.attempts+1,updated_at=CURRENT_TIMESTAMP";
  const sourceHash = await sha256(JSON.stringify(messages.map(m=>[m.ts,m.text,m.deleted])));
  const existing = await prep(db,'SELECT source_hash FROM intel_meetings WHERE id = ?',id).first();
  if (existing?.source_hash === sourceHash) {
    if (jobId) await prep(db,jobSql,jobId,id,runType).run();
    return {ok:true,status:'unchanged',meetingId:id,clientId:meeting.clientId,sourceMessages:messages.length};
  }
  const now = new Date().toISOString();
  const status = meeting.meetingType === 'UNCLASSIFIED' ? 'needs_review' : 'active';
  const statements = [
    prep(db, 'INSERT INTO intel_meetings (id,workspace_id,channel_id,root_ts,circleback_id,client_id,title,meeting_type,source_url,source_hash,source_version,status,processed_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,meeting_type=excluded.meeting_type,source_url=excluded.source_url,source_hash=excluded.source_hash,source_version=intel_meetings.source_version+1,status=excluded.status,processed_at=excluded.processed_at',
      id, meeting.workspaceId,meeting.channelId,meeting.rootTs,meeting.circlebackId,meeting.clientId,meeting.title,meeting.meetingType,meeting.sourceUrl,sourceHash,status,now),
    prep(db, "UPDATE intel_source_messages SET state='removed',last_seen_at=? WHERE meeting_id=?",now,id),
    prep(db, "UPDATE intel_facts SET state='superseded',last_seen_at=? WHERE meeting_id=? AND state='active'",now,id),
  ];
  for (const msg of messages) {
    const sourceHashPerMessage = await sha256(msg.text);
    statements.push(prep(db,
      "INSERT INTO intel_source_messages (meeting_id,message_ts,source_url,content_hash,state,last_seen_at) VALUES (?,?,?,?,?,?) ON CONFLICT(meeting_id,message_ts) DO UPDATE SET source_url=excluded.source_url,content_hash=excluded.content_hash,state=excluded.state,last_seen_at=excluded.last_seen_at",
      id,msg.ts,messageUrl(meeting.channelId,msg.ts,meeting.rootTs),sourceHashPerMessage,msg.deleted?'removed':'active',now));
  }
  for (const fact of facts) {
    const key = 'fact_' + (await sha256(id + ':' + fact.sourceMessageTs + ':' + fact.kind + ':' + fact.excerpt)).slice(0,40);
    statements.push(prep(db,
      "INSERT INTO intel_facts (id,meeting_id,source_message_ts,kind,value,excerpt,source_url,certainty,state,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,'active',?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,excerpt=excluded.excerpt,source_url=excluded.source_url,certainty=excluded.certainty,state='active',last_seen_at=excluded.last_seen_at",
      key,id,fact.sourceMessageTs,fact.kind,fact.value,fact.excerpt,messageUrl(meeting.channelId,fact.sourceMessageTs,meeting.rootTs),fact.certainty,now,now));
  }
  if (jobId) statements.push(prep(db,jobSql,jobId,id,runType));
  // D1 batch is atomic; source/fact invalidations roll back if an upsert fails.
  await db.batch(statements);
  return {ok:true,status:existing?'updated':'created',meetingId:id,clientId:meeting.clientId,sourceMessages:messages.length,facts:facts.length};
}

export async function removeCirclebackMeeting(env,{workspaceId,channelId,rootTs}) {
  const db=intelDb(env),id=await meetingId(workspaceId,channelId,rootTs);
  const exists=await prep(db,'SELECT id FROM intel_meetings WHERE id=?',id).first();
  if (!exists) return {ok:true,status:'no-record'};
  await db.batch([
    prep(db,'DELETE FROM intel_confirmations WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_facts WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_source_messages WHERE meeting_id=?',id),
    prep(db,'DELETE FROM intel_meetings WHERE id=?',id),
  ]);
  return {ok:true,status:'removed',meetingId:id};
}

export async function confirmationState(env,{meetingId: id}) {
  if (!/^cb_[a-f0-9]{40}$/.test(String(id||''))) throw new Error('INVALID_INTEL_MEETING_ID');
  const row=await prep(intelDb(env),'SELECT message_ts FROM intel_confirmations WHERE meeting_id=?',id).first();
  return {ok:true,messageTs:row?.message_ts||''};
}
export async function recordConfirmation(env,{meetingId: id,messageTs}) {
  const ts=String(messageTs||'');
  if(!id.startsWith('cb_') || id.length!==43 || !ts.includes('.') || !Number.isFinite(Number(ts))) throw new Error('INVALID_CONFIRMATION_IDENTITY');
  const db=intelDb(env);
  const existing=await prep(db,'SELECT id FROM intel_meetings WHERE id=?',id).first();
  if(!existing)throw new Error('INTEL_MEETING_NOT_FOUND');
  await prep(db,'INSERT INTO intel_confirmations (meeting_id,message_ts) VALUES (?,?) ON CONFLICT(meeting_id) DO NOTHING',id,messageTs).run();
  return confirmationState(env,{meetingId:id});
}

export async function backfillState(env,{runId}) {
  const db=intelDb(env);
  if (!/^circleback-bremer-\d{4}-\d{2}-\d{2}$/.test(String(runId))) throw new Error('INVALID_BACKFILL_RUN');
  const row=await prep(db,'SELECT cursor,backfill_start,last_success_at FROM intel_sync_cursors WHERE source_id=?',runId).first();
  return {ok:true,runId,cursor:row?.cursor||'',oldest:row?.backfill_start||'',done:row?.cursor==='__DONE__'};
}

export async function checkpointBackfill(env,{runId,cursor,oldest,done=false}) {
  const db=intelDb(env);
  if (!/^circleback-bremer-\d{4}-\d{2}-\d{2}$/.test(String(runId)) || !/^\d{9,13}$/.test(String(oldest))) throw new Error('INVALID_BACKFILL_CHECKPOINT');
  const next=done?'__DONE__':String(cursor||'');
  await prep(db,'INSERT INTO intel_sync_cursors (source_id,cursor,backfill_start,last_success_at,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(source_id) DO UPDATE SET cursor=excluded.cursor,backfill_start=excluded.backfill_start,last_success_at=excluded.last_success_at,updated_at=CURRENT_TIMESTAMP',
    runId,next,String(oldest),new Date().toISOString()).run();
  return {ok:true,status:done?'complete':'checkpointed'};
}

export async function pruneOldMeetings(env,{retentionDays}) {
  const db=intelDb(env),days=Number(retentionDays);
  if(!Number.isInteger(days)||days<30||days>3650)throw new Error('INVALID_RETENTION_POLICY');
  const cutoff=String(Math.floor(Date.now()/1000)-days*86400);
  const condition='CAST(root_ts AS REAL) < CAST(? AS REAL)';
  // A single D1 transaction, no raw content is written to the audit record.
  await db.batch([
    prep(db,'DELETE FROM intel_confirmations WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_facts WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_source_messages WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_meetings WHERE '+condition,cutoff),
    prep(db,"DELETE FROM intel_ingest_jobs WHERE created_at < datetime('now', '-' || ? || ' days')",days),
  ]);
  return {ok:true,status:'pruned'};
}))) throw new Error('INVALID_CONFIRMATION_IDENTITY');
  const db=intelDb(env);
  const existing=await prep(db,'SELECT id FROM intel_meetings WHERE id=?',id).first();
  if(!existing)throw new Error('INTEL_MEETING_NOT_FOUND');
  await prep(db,'INSERT INTO intel_confirmations (meeting_id,message_ts) VALUES (?,?) ON CONFLICT(meeting_id) DO NOTHING',id,messageTs).run();
  return confirmationState(env,{meetingId:id});
}

export async function backfillState(env,{runId}) {
  const db=intelDb(env);
  if (!/^circleback-bremer-\d{4}-\d{2}-\d{2}$/.test(String(runId))) throw new Error('INVALID_BACKFILL_RUN');
  const row=await prep(db,'SELECT cursor,backfill_start,last_success_at FROM intel_sync_cursors WHERE source_id=?',runId).first();
  return {ok:true,runId,cursor:row?.cursor||'',oldest:row?.backfill_start||'',done:row?.cursor==='__DONE__'};
}

export async function checkpointBackfill(env,{runId,cursor,oldest,done=false}) {
  const db=intelDb(env);
  if (!/^circleback-bremer-\d{4}-\d{2}-\d{2}$/.test(String(runId)) || !/^\d{9,13}$/.test(String(oldest))) throw new Error('INVALID_BACKFILL_CHECKPOINT');
  const next=done?'__DONE__':String(cursor||'');
  await prep(db,'INSERT INTO intel_sync_cursors (source_id,cursor,backfill_start,last_success_at,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(source_id) DO UPDATE SET cursor=excluded.cursor,backfill_start=excluded.backfill_start,last_success_at=excluded.last_success_at,updated_at=CURRENT_TIMESTAMP',
    runId,next,String(oldest),new Date().toISOString()).run();
  return {ok:true,status:done?'complete':'checkpointed'};
}

export async function pruneOldMeetings(env,{retentionDays}) {
  const db=intelDb(env),days=Number(retentionDays);
  if(!Number.isInteger(days)||days<30||days>3650)throw new Error('INVALID_RETENTION_POLICY');
  const cutoff=String(Math.floor(Date.now()/1000)-days*86400);
  const condition='CAST(root_ts AS REAL) < CAST(? AS REAL)';
  // A single D1 transaction, no raw content is written to the audit record.
  await db.batch([
    prep(db,'DELETE FROM intel_confirmations WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_facts WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_source_messages WHERE meeting_id IN (SELECT id FROM intel_meetings WHERE '+condition+')',cutoff),
    prep(db,'DELETE FROM intel_meetings WHERE '+condition,cutoff),
    prep(db,"DELETE FROM intel_ingest_jobs WHERE created_at < datetime('now', '-' || ? || ' days')",days),
  ]);
  return {ok:true,status:'pruned'};
}