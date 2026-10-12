// Pure, fail-closed schema and empty-data check before resuming ONE
// previously migrated NONPRODUCTION remote D1 quota proof.
// No Cloudflare API, Worker invocation, or network operations here.
export const EXPECTED_PROBE_TABLES=Object.freeze([
  'chmi_audit',
  'chmi_budget_daily',
  'chmi_documents',
  'chmi_evidence',
  'chmi_jobs',
  'chmi_observation_evidence',
  'chmi_observations',
  'chmi_pilot_request_global',
  'chmi_pilot_request_reservations',
  'chmi_pilot_request_source',
  'chmi_pilot_source_clock',
  'chmi_source_review_events',
  'chmi_source_review_policies',
  'chmi_sources',
]);
const blocked=reason=>{throw new TypeError('Remote D1 resume blocked: '+reason);};
export function rowsFromOneD1Statement(payload){
  const statements=Array.isArray(payload)?payload:[payload];
  if(statements.length!==1 || !statements[0] || typeof statements[0]!=='object' ||
     statements[0].success===false || !Array.isArray(statements[0].results))
    blocked('unexpected_remote_sql_response');
  return statements[0].results;
}
export function assertMigratedEmptyRemoteProbe(schemaPayload,countsPayload){
  const schema=rowsFromOneD1Statement(schemaPayload);
  const present=schema.map(row=>row?.name);
  if(present.some(x=>typeof x!=='string') ||
     present.length!==EXPECTED_PROBE_TABLES.length ||
     new Set(present).size!==EXPECTED_PROBE_TABLES.length ||
     EXPECTED_PROBE_TABLES.some(name=>!present.includes(name)))
    blocked('migrated_schema_mismatch_or_incomplete');
  const rows=rowsFromOneD1Statement(countsPayload);
  if(rows.length!==1||!rows[0]||typeof rows[0]!=='object'||
     Object.keys(rows[0]).length!==EXPECTED_PROBE_TABLES.length)
    blocked('remote_row_counts_missing');
  for(const name of EXPECTED_PROBE_TABLES){
    if(!Object.hasOwn(rows[0],name) ||
       typeof rows[0][name]!=='number' ||
       !Number.isSafeInteger(rows[0][name]) ||
       rows[0][name]!==0)
      blocked('nonempty_or_invalid_table_'+name);
  }
  return Object.freeze({
    schemaVerified:true,
    verifiedTableCount:EXPECTED_PROBE_TABLES.length,
    emptyBeforeProof:true,
    canRunResumeOnly:true,
  });
}

/**
 * Require a successful READ-ONLY query through the running Worker D1 binding
 * before permitting the separate fictional test driver to seed any records.
 * This cannot be satisfied by a healthy HTTP listener with a dead proxy.
 */
export function assertReadOnlyWorkerD1Ready(snapshot){
  const counters=['global','source','reservations','clocks'];
  if(!snapshot || typeof snapshot!=='object' || Array.isArray(snapshot) ||
     snapshot.mode!=='offline_d1_worker_fixture' ||
     Object.keys(snapshot).length!==counters.length+1 ||
     counters.some(k=>!Object.hasOwn(snapshot,k) || snapshot[k]!==0))
    blocked('worker_d1_binding_not_ready_or_already_used');
  return Object.freeze({workerD1ReadVerified:true,emptyBeforeProof:true});
}
