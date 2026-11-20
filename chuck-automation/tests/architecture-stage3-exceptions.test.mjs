import test from 'node:test';
import assert from 'node:assert/strict';
import {organizationReadSource} from '../../shared/data-access/organizationReadPolicy.mjs';
import {classifyCanonicalExceptionEvidence,summarizeCanonicalExceptionEvidence} from '../../shared/data-access/stage3ExceptionEvidence.mjs';
import {listOrgPeople,getOrgPerson} from '../../chuck-data-engine/src/data/db/organization/store.js';
const a=(exception_type,source_key,source_reference,operational_role='')=>({exception_type,source_key,source_reference,operational_role});
test('Stage3 exceptions are classified as evidence, never permissions',()=>{
 const rows=[
  ...Array.from({length:11},()=>a('UNREGISTERED_CLIENT_OWNER','Client A','0')),
  ...Array.from({length:3},()=>a('UNREGISTERED_CLIENT_OWNER','Client B','#N/A')),
  ...Array.from({length:16},()=>a('UNREGISTERED_CLIENT_OWNER','Client C','U0BH6H9001')),
  ...Array.from({length:4},()=>a('SDR_ORG_MANAGER_DRIFT','U0A00000001','U0A00000001','ATL')),
  ...Array.from({length:4},()=>a('SDR_SELF_ATL_REFERENCE','U0A00000001','U0A00000001','ATL')),
  a('INCOMPATIBLE_SDR_REPORTING_ROLE','U0A00000002','U0A00000002','COE_ATL')
 ];
 const summary=summarizeCanonicalExceptionEvidence(rows);
 assert.equal(summary.unresolvedRecords,39);
 assert.equal(summary.humanOwnerDecisionsRequired,16);
 assert.deepEqual(summary.classifications,{
  ATL_SELF_COMPATIBILITY_ROW:8,EXPLICIT_NONIDENTITY_PLACEHOLDER:14,
  NON_SDR_LEGACY_REPORTING_ROW:1,UNVERIFIED_CLIENT_OWNER_REFERENCE:16
 });
 assert.equal(summary.permissionOrAssignmentAutoFixAllowed,false);
 assert.equal(summary.sourceReviewStatusChanged,false);
 for(const row of rows){
  const status=classifyCanonicalExceptionEvidence(row);
  assert.equal(status.authorizesAssignment,false);
  assert.equal(status.authorizesAccess,false);
 }
});
test('Stage3 inconsistent ATL labels and fake people are not auto-resolved',()=>{
 assert.equal(classifyCanonicalExceptionEvidence(a('SDR_ORG_MANAGER_DRIFT','U0A00000002','U0A00000003','ATL')).disposition,'UNCLASSIFIED_REQUIRES_VERIFICATION');
 assert.equal(classifyCanonicalExceptionEvidence(a('UNREGISTERED_CLIENT_OWNER','client','U0A00000001')).requiresHumanOwnerDecision,true);
 assert.equal(classifyCanonicalExceptionEvidence(a('INCOMPATIBLE_SDR_REPORTING_ROLE','x','x','')).requiresHumanOwnerDecision,true);
});
test('Stage3 data-engine canonical read is display-only and does not affect authorization',async()=>{
 assert.equal(organizationReadSource({CHUCK_CANONICAL_OPS_READS_ENABLED:'true'},{entity:'people',purpose:'display'}),'v_canonical_org_people_current');
 assert.equal(organizationReadSource({CHUCK_CANONICAL_OPS_READS_ENABLED:'false'},{entity:'people',purpose:'display'}),'org_people');
 assert.equal(organizationReadSource({CHUCK_CANONICAL_OPS_READS_ENABLED:'true'},{entity:'people',purpose:'authorization'}),'org_people');
 assert.equal(organizationReadSource({CHUCK_CANONICAL_OPS_READS_ENABLED:'true'},{entity:'accounts',purpose:'display'}),'account_team_mapping');
 assert.equal(organizationReadSource({CHUCK_CANONICAL_OPS_READS_ENABLED:'true'},{entity:'sdr',purpose:'display'}),'sdr_reporting_mapping');
 assert.throws(()=>organizationReadSource({},{entity:'users;DROP TABLE'}));
 const sql=[];
 const db={prepare(statement){sql.push(statement);return{bind(){return this},async first(){return{member_id:'U12345678',name:'Test Employee',role:'SDR',team:'SDR',active:1}},async all(){return{results:[]}}}}};
 await listOrgPeople({CHUCK_DATA_DB:db,CHUCK_CANONICAL_OPS_READS_ENABLED:'true'});
 assert(sql[0].includes('FROM v_canonical_org_people_current'));
 sql.length=0;
 await getOrgPerson({CHUCK_DATA_DB:db,CHUCK_CANONICAL_OPS_READS_ENABLED:'true'},'U12345678');
 assert(sql[0].includes('FROM org_people'));
});
