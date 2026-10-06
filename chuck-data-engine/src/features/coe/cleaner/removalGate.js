import { applySharedEligibility, collectEligibilityContacts, loadEligibilitySnapshot } from '../data/eligibility.js';
import { serializeCleanerArtifacts } from './workbook.js';

export async function applyCleanerRemovalGate(env, result = {}, hooks = {}) {
  const loadSnapshot = hooks.loadSnapshot || loadEligibilitySnapshot;
  const serialize = hooks.serialize || serializeCleanerArtifacts;
  const contacts = collectEligibilityContacts(result.callHeaders,result.callRows,result.emailHeaders,result.emailRows);
  const snapshot = await loadSnapshot(env, contacts);
  const filtered = applySharedEligibility({
    callHeaders:result.callHeaders, callRows:result.callRows,
    emailHeaders:result.emailHeaders, emailRows:result.emailRows,
    snapshot
  });
  return serialize({
    ...result,
    callRows:filtered.callRows,
    emailRows:filtered.emailRows,
    eligibilityStats:{...filtered.stats},
    eligibilityDiagnostics:{
      removalSource:snapshot?.removalSource||'',
      gridRowsRead:Number(snapshot?.gridRowsRead||0),
      gridBucketsRead:Number(snapshot?.gridBucketsRead||0)
    },
    stats:{...(result.stats||{}),callRows:filtered.callRows.length,emailRows:filtered.emailRows.length}
  });
}
