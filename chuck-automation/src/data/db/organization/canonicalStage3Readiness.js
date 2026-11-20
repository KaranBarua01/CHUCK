// CHUCK CAN Stage 3: internal, read-only reconciliation and cutover gates.
// Do not expose raw source member IDs without existing Admin authorization.
// This module grants NO roles, client scopes, or permission changes.
import {getMappingDb} from "./store.js";
import {summarizeCanonicalExceptionEvidence} from "../../../../../shared/data-access/stage3ExceptionEvidence.mjs";

function int(value){return Number(value??0)||0;}

/** Summarizes canonical parity; does not itself authorize a traffic cutover.
 * Old-table inventory includes SQLite triggers/views, not source-code callers.
 */
export async function getCanonicalStage3Readiness(env){
 const db=getMappingDb(env);
 const queries=[
  "SELECT COUNT(*) AS n FROM org_people o "+
   "LEFT JOIN v_canonical_org_people_current c ON c.member_id=o.member_id "+
   "WHERE c.member_id IS NULL OR o.name IS NOT c.name "+
   "OR o.email IS NOT c.email OR o.team IS NOT c.team "+
   "OR o.role IS NOT c.role OR o.active IS NOT c.active "+
   "OR o.manager_member_id IS NOT c.manager_member_id",
  "SELECT COUNT(*) AS n FROM account_team_mapping a "+
   "LEFT JOIN v_canonical_account_team_current c ON c.account=a.account "+
   "WHERE c.account IS NULL OR a.active IS NOT c.active",
  "SELECT COUNT(*) AS n FROM v_canonical_client_owner_ref_evidence "+
   "WHERE evidence_status='SOURCE_CANONICAL_CONFLICT'",
  "SELECT COUNT(*) AS n FROM v_canonical_client_owner_ref_evidence "+
   "WHERE evidence_status IN ('UNVERIFIED_IDENTITY','DIRECTORY_ID_WITHOUT_ASSIGNMENT')",
  "SELECT COUNT(*) AS n FROM v_canonical_client_owner_ref_evidence "+
   "WHERE evidence_status='NONIDENTITY_SOURCE_PLACEHOLDER'",
  "SELECT COUNT(*) AS n FROM v_canonical_stage3_dependency_inventory",
  "SELECT COUNT(*) AS n FROM qbo_records",
  "SELECT COUNT(*) AS n FROM v_canonical_daily_qbo_current",
  "SELECT COUNT(*) AS n FROM canonical_migration_exceptions "+
   "WHERE review_status='PENDING'",
  "SELECT COUNT(*) AS n FROM v_canonical_qbo_evidence WHERE client_id IS NULL"
 ];
 const rows=await Promise.all(queries.map(sql=>db.prepare(sql).first()));
 const [employeeMismatch,clientMismatch,conflictedOwners,unverifiedOwners,
   nonidentityPlaceholders,legacySqlDependencies,sourceQbo,canonicalQbo,
   pendingReviewExceptions,unresolvedQbo] = rows.map(x=>int(x?.n));
 return {
   employeeMismatch,clientMismatch,conflictedOwners,unverifiedOwners,
   nonidentityPlaceholders,legacySqlDependencies,sourceQbo,canonicalQbo,
   pendingReviewExceptions,unresolvedQbo,
   readyForDeletion:false,
   reason:"Source-table retirement requires zero active SQL/code dependencies, separate SAGI configuration and verified authorization parity."
 };
}

/** Evidence-only counts; a placeholder is NOT an employee. */
export async function getCanonicalStage3OwnerStatuses(env){
 const db=getMappingDb(env);
 const rs=await db.prepare(
   "SELECT evidence_status,COUNT(*) AS slots,COUNT(DISTINCT client_id) AS clients "+
   "FROM v_canonical_client_owner_ref_evidence "+
   "GROUP BY evidence_status ORDER BY evidence_status"
 ).all();
 return (rs?.results||[]).map(x=>({
  status:String(x.evidence_status),slots:int(x.slots),clients:int(x.clients)
 }));
}

/** Never infer legal client identity from a matching historical name. */
export async function listCanonicalHistoricalAccountReview(env,{limit=50}={}){
 const db=getMappingDb(env);
 const n=Math.min(100,Math.max(1,Math.floor(Number(limit)||50)));
 const rs=await db.prepare(
   "SELECT normalized_label,sample_source_label,qbo_records,"+
   "coe_master_contacts_with_same_label,evidence_level "+
   "FROM v_canonical_historical_account_review "+
   "ORDER BY qbo_records DESC,normalized_label LIMIT ?"
 ).bind(n).all();
 return rs?.results||[];
}

/** Internal-only evidence report. Callers must enforce existing Admin access. */
export async function getCanonicalStage3ExceptionEvidence(env){
 const db=getMappingDb(env);
 const data=await db.prepare(
  "SELECT e.exception_type,e.source_key,e.source_reference,o.role AS operational_role "+
  "FROM canonical_migration_exceptions e "+
  "LEFT JOIN org_people o ON o.member_id=e.source_key "+
  "WHERE e.review_status IN ('PENDING','EVIDENCE_REVIEW') "+
  "ORDER BY e.exception_id"
 ).all();
 return summarizeCanonicalExceptionEvidence(data?.results||[]);
}
