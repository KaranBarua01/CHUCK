/** Deterministic, evidence-only categorization of existing canonical migration exceptions.
 * No assignment, manager, role, or privileged access may be inferred from this result.
 * A classification is NOT a human approval or a review_status mutation.
 */
const SENTINELS=new Set(['','0','#n/a','n/a','na','none','null','-','unassigned']);
const safeText=v=>String(v??'').trim();
export function classifyCanonicalExceptionEvidence(row={}){
 const kind=safeText(row.exception_type),ref=safeText(row.source_reference);
 const role=safeText(row.operational_role).toUpperCase();
 const self=ref!==''&&ref===safeText(row.source_key);
 if(kind==='UNREGISTERED_CLIENT_OWNER'){
  if(SENTINELS.has(ref.toLowerCase()))return Object.freeze({
   disposition:'EXPLICIT_NONIDENTITY_PLACEHOLDER',requiresHumanOwnerDecision:false,
   authorizesAssignment:false,authorizesAccess:false
  });
  return Object.freeze({disposition:'UNVERIFIED_CLIENT_OWNER_REFERENCE',
   requiresHumanOwnerDecision:true,authorizesAssignment:false,authorizesAccess:false});
 }
 if((kind==='SDR_SELF_ATL_REFERENCE'||kind==='SDR_ORG_MANAGER_DRIFT')
    &&self&&role==='ATL')return Object.freeze({
    disposition:'ATL_SELF_COMPATIBILITY_ROW',requiresHumanOwnerDecision:false,
    authorizesAssignment:false,authorizesAccess:false
   });
 if(kind==='INCOMPATIBLE_SDR_REPORTING_ROLE'&&role!=='SDR'&&role!=='')
  return Object.freeze({disposition:'NON_SDR_LEGACY_REPORTING_ROW',
   requiresHumanOwnerDecision:false,authorizesAssignment:false,authorizesAccess:false});
 return Object.freeze({disposition:'UNCLASSIFIED_REQUIRES_VERIFICATION',
  requiresHumanOwnerDecision:true,authorizesAssignment:false,authorizesAccess:false});
}
export function summarizeCanonicalExceptionEvidence(rows=[]){
 const byDisposition=new Map();let humanDecisions=0;
 for(const row of rows){
  const group=classifyCanonicalExceptionEvidence(row);
  byDisposition.set(group.disposition,(byDisposition.get(group.disposition)||0)+1);
  if(group.requiresHumanOwnerDecision)humanDecisions++;
 }
 return Object.freeze({
  unresolvedRecords:rows.length,humanOwnerDecisionsRequired:humanDecisions,
  classifications:Object.freeze(Object.fromEntries([...byDisposition].sort(([a],[b])=>a.localeCompare(b)))),
  permissionOrAssignmentAutoFixAllowed:false,
  sourceReviewStatusChanged:false
 });
}
