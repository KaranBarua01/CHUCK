// The existing QBO row is the transactional outbox. Its pending index
// membership changes atomically with approval, a recording revision, receipt,
// retry schedule or terminal review. No polling table, mirror or cache.
const field=path=>"coalesce(json_extract(workflow_delivery_json,'$."+path+"'),'')";
export const opsSourceSql="(CASE WHEN trim(coalesce(call_recording_file_id,''))<>'' THEN trim(call_recording_file_id) "+
 "WHEN length(trim(call_recording)) BETWEEN 7 AND 128 AND trim(call_recording) GLOB 'F[A-Z0-9]*' AND substr(trim(call_recording),2) NOT GLOB '*[^A-Z0-9]*' THEN trim(call_recording) ELSE '' END)";
const recording="trim(coalesce(call_recording,''))";
const revision=field('ATL_RECORDING_REVISION.request_id');
const suffix="(CASE WHEN length("+revision+")=32 THEN '_'||"+revision+" ELSE '' END)";
export const opsFingerprintSql="("+opsSourceSql+"||':'||"+revision+")";
const f=(kind,name)=>"coalesce(json_extract(workflow_delivery_json,'$.\"OPS_RECORDING_"+kind+"'||"+suffix+"||'\"."+name+"'),'')";
const parentTs=field('OPS_HANDOFF.ts'),parentChannel=field('OPS_HANDOFF.channel_id');
const sameFingerprint=field('OPS_RECONCILIATION.fingerprint')+"="+opsFingerprintSql;
const manual="("+[
 field('OPS_MANUAL_RECORDING.status')+"='MANUAL_ATTACHED'",
 field('OPS_MANUAL_RECORDING.file_id')+"<>''",
 field('OPS_MANUAL_RECORDING.attachment_ts')+"<>''",
 field('OPS_MANUAL_RECORDING.expected_source_file_id')+"="+opsSourceSql,
 field('OPS_MANUAL_RECORDING.revision_request_id')+"="+revision,
 field('OPS_MANUAL_RECORDING.thread_ts')+"="+parentTs,
 field('OPS_MANUAL_RECORDING.channel_id')+"="+parentChannel
].join(" AND ")+")";
// Exact, deterministic expressions shared by the CREATE INDEX and read path.
// Keep the environment-specific test channel filter outside the index.
export const opsPendingSql=[
 "refresh_run_id='CHUCK_SLACK'",
 "record_type='Meeting'",
 "qbo='Meeting'",
 "approved='Yes'",
 "workflow_submission_id IS NOT NULL",
 "trim(coalesce(workflow_source_channel_id,''))<>''",
 "lower(trim(coalesce(account,'')))<>'test manufacturing'",
 "json_extract(workflow_last_decision_json,'$.decision')='APPROVED'",
 "("+field('OPS_HANDOFF.status')+"<>'SENT' OR "+parentTs+"='' OR ("+
 opsSourceSql+"<>'' AND ("+f('FILE','status')+"<>'SENT' OR "+f('FILE','file_id')+"='') AND NOT "+manual+") OR ("+
 opsSourceSql+"='' AND ("+recording+" LIKE 'https://%' OR "+recording+" LIKE 'http://%') AND "+f('FILE','status')+"<>'SENT' AND "+f('REF','status')+"<>'SENT'))",
 "(NOT ("+sameFingerprint+") OR "+field('OPS_RECONCILIATION.status')+"<>'NEEDS_REVIEW')"
].join(" AND ");
export const opsDueSql="CASE WHEN "+sameFingerprint+" THEN "+field('OPS_RECONCILIATION.next_attempt_at')+" ELSE '' END";
export const OPS_DUE_INDEX='idx_qbo_ops_pending_due_v1';
export const OPS_DUE_INDEX_SQL="CREATE INDEX IF NOT EXISTS "+OPS_DUE_INDEX+" ON qbo_records(("+opsDueSql+"),id) WHERE "+opsPendingSql;
export const SUBMISSION_LOOKUP_INDEX_SQL="CREATE INDEX IF NOT EXISTS idx_qbo_chuck_submission_id ON qbo_records(workflow_submission_id) WHERE refresh_run_id='CHUCK_SLACK' AND workflow_submission_id IS NOT NULL";
// INDEXED BY is deliberate: if deployment misses the additive migration,
// fail visibly instead of silently reverting to historical full table scans.
// Runtime limit is capped at two; the point lookup is a separate event path.
export const OPS_RECOVERY_SQL="SELECT id,workflow_submission_id,workflow_delivery_json delivery,"+opsFingerprintSql+" fingerprint FROM qbo_records INDEXED BY "+OPS_DUE_INDEX+" WHERE "+opsPendingSql+" AND coalesce(workflow_source_channel_id,'')<>? AND ("+opsDueSql+")<=? ORDER BY ("+opsDueSql+"),id LIMIT ?";
export const OPS_EVENT_SQL="SELECT id,workflow_submission_id,workflow_delivery_json delivery,"+opsFingerprintSql+" fingerprint FROM qbo_records WHERE id=? AND "+opsPendingSql+" AND coalesce(workflow_source_channel_id,'')<>? AND ("+opsDueSql+")<=? LIMIT 1";
