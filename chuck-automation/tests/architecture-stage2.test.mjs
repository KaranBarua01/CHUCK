import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  DATA_CONTRACT_VERSION, canonicalUser, canonicalClient, operationalPerson,
  accountOwnerSnapshot, boundedAttributePackage, evidenceBackedFact,
  requireUserId, requireClientId
} from '../../shared/data-contracts/v1.mjs';
import {operationalAssignment,workflowTask,businessEvent} from '../../shared/data-contracts/operations.mjs';
import {createCanonicalRepository} from '../../shared/data-access/canonicalRepository.mjs';
import {
  prepareAdminEventStatement,createAdminHistoryRepository
} from '../../shared/data-access/adminEventRepository.mjs';
import {canonicalRepositoryFor as automationRepository} from '../src/data/db/organization/unifiedRepository.js';
import {canonicalRepositoryFor as dataEngineRepository} from '../../chuck-data-engine/src/data/db/organization/unifiedRepository.js';

const employee = {user_id:1001,slack_member_id:'U12345678',
  display_name:'Test Employee',employee_email:'user@example.test',
  operational_team:'SDR',operational_active:1,profile_observed_at_utc:'2026-11-20T08:00:00Z'};
const client = {client_id:2001,account_key:'Acro',display_name:'Acro',operational_active:1,
  profile_observed_at_utc:'2026-11-20T08:00:00Z'};
const legacy = {member_id:'U12345678',name:'Test Employee',team:'SDR',role:'ATL',
  manager_member_id:null,active:1};
const legacyClient = {account:'Acro',coe_member_id:'U99999999',atl_member_id:'U12345678',
  apm_member_id:'0',sdr_member_id:null,pm_member_id:null,active:1};
function fixture() {
  const calls=[];
  const db={prepare(sql) {
    const statement={sql,args:[],
      bind(...params){this.args=params;return this;},
      async first() {
        calls.push({kind:'first',sql,args:this.args});
        if(sql.includes('FROM user_registry'))return employee;
        if(sql.includes('FROM client_registry'))return client;
        if(sql.includes('FROM org_people'))return legacy;
        if(sql.includes('FROM account_team_mapping'))return legacyClient;
        throw Error('Unexpected SQL: '+sql);
      },
      async all() {
        calls.push({kind:'all',sql,args:this.args});
        if(sql.includes('FROM v_client_team_assignment_rows'))
          return {results:[{client_assignment_id:1,client_id:2001,user_id:1001,
            responsibility:'ATL',evidence_status:'SOURCE_REFERENCE',
            source_table:'account_team_mapping',source_key:'Acro',
            slack_member_id:'U12345678'}]};
        if(sql.includes('FROM canonical_migration_exceptions'))
          return {results:[{exception_type:'UNREGISTERED_CLIENT_OWNER',records:30}]};
        if(sql.includes('FROM v_admin_history_unified_v1'))
          return {results:[{event_id:'legacy1',source_system:'LEGACY_MAPPING'}]};
        throw Error('Unexpected SQL: '+sql);
      }
    };return statement;
  }};return {db,calls};
}

test('canonical IDs are stable identity and never automatically permissions',()=>{
  assert.equal(requireUserId('1001'),1001);
  assert.equal(requireClientId('2001'),2001);
  assert.throws(()=>requireUserId('abc'));
  assert.throws(()=>requireClientId(-4));
  const u=canonicalUser(employee),c=canonicalClient(client);
  assert.equal(u.schemaVersion,DATA_CONTRACT_VERSION);
  assert.equal(u.slackMemberId,'U12345678');
  assert.equal(c.clientId,2001);
  assert.equal(u.profileTeamObservation,'SDR');
  assert.equal(Object.hasOwn(u,'authorizedRole'),false);
  assert.equal(operationalPerson(legacy).role,'ATL');
  assert.equal(operationalPerson(legacy).authority,'org_people');
});

test('unknown legacy owner strings and zero sentinels are not invented user IDs',()=>{
  const snapshot=accountOwnerSnapshot(legacyClient);
  assert.equal(snapshot.ownerSlackReferences.APM,null);
  assert.equal(snapshot.ownerSlackReferences.COE,'U99999999');
  assert.equal(snapshot.evidence,'SOURCE_REFERENCE_UNVERIFIED');
});

test('bounded JSON packages reject oversized, nested and illegal attributes',()=>{
  const pkg=boundedAttributePackage({namespace:'client.capabilities',
    attributes:{plantCount:2,region:'North'}});
  assert.equal(pkg.schemaVersion,1);
  assert.throws(()=>boundedAttributePackage({namespace:'bad pack',attributes:{ok:1}}));
  assert.throws(()=>boundedAttributePackage({namespace:'client',attributes:{nested:{yes:true}}}));
  assert.throws(()=>boundedAttributePackage({namespace:'client',attributes:{x:'x'.repeat(8000)}}));
});

test('derived intelligence cannot masquerade as verified source evidence',()=>{
  const base={clientId:2001,subjectType:'client',predicate:'capability',value:'CNC',
    observedAt:'2026-11-20T08:30:00Z'};
  assert.throws(()=>evidenceBackedFact({...base,verification:'VERIFIED'}));
  assert.throws(()=>evidenceBackedFact({...base,verification:'INFERRED'}));
  const verified=evidenceBackedFact({...base,verification:'VERIFIED',
    sourceType:'public_website',sourceRef:'https://example.test/facility'});
  assert.equal(verified.verification,'VERIFIED');
  assert.equal(verified.clientId,2001);
  const inferred=evidenceBackedFact({...base,verification:'INFERRED',inferredBy:'model-v1'});
  assert.equal(inferred.verification,'INFERRED');
});

test('one read-only repository serves both Workers, with legacy role authority',async()=>{
  const {db,calls}=fixture();
  const a=automationRepository({CHUCK_DATA_DB:db});
  const b=dataEngineRepository({CHUCK_DATA_DB:db});
  assert.equal((await a.userBySlack('U12345678')).userId,1001);
  assert.equal((await b.clientByAccountKey('Acro')).clientId,2001);
  assert.equal((await a.operationalPerson('U12345678')).role,'ATL');
  assert.equal((await a.userParity('U12345678')).parity,true);
  assert.equal((await a.clientParity('Acro')).parity,true);
  const edges=await a.currentClientAssignments(2001);
  assert.equal(edges[0].authorizesAccess,false);
  assert.equal(edges[0].responsibility,'ATL');
  const unresolved=await b.pendingCanonicalExceptions();
  assert.equal(unresolved[0].records,30);
  assert.equal(calls.some(x=>/\b(?:INSERT|UPDATE|DELETE|DROP)\b/i.test(x.sql)),false);
});

test('admin audit is a bound transactional statement and rejects unverified input',()=>{
  const {db}=fixture();
  const statement=prepareAdminEventStatement(db,{
    requestId:'req-aabbccdd',actorMemberId:'U12345678',entityType:'person',
    entityKey:'U99999999',action:'person.update',
    before:{role:'SDR'},after:{role:'ATL'},
    reason:'Approved promotion',sourceSystem:'LYNX_ADMIN_CONTROL',
    context:{ticket:'T1'},recordedAt:'2026-11-20T09:00:00Z'
  });
  assert.equal(statement.sql.includes('INSERT INTO admin_event_log_v1'),true);
  assert.equal((statement.sql.match(/\?/g)||[]).length,statement.args.length);
  assert.equal(statement.args[0],'admin:v1:req-aabbccdd:0');
  assert.equal(statement.args[3],'U12345678');
  assert.throws(()=>prepareAdminEventStatement(db,{
    requestId:'req-aabbccdd',actorMemberId:'U12345678',entityType:'person',
    entityKey:'U99999999',action:'person.update',
    after:{},reason:'short',recordedAt:'2026-11-20T09:00:00Z'}));
});

test('unified history refuses unauthorized readers and retains legacy rows',async()=>{
  const {db}=fixture();
  const repo=createAdminHistoryRepository(db,{authorize:async p=>p?.valid===true});
  await assert.rejects(repo.list({principal:{valid:false}}),/denied/);
  const history=await repo.list({principal:{valid:true},entityType:'person',limit:5});
  assert.equal(history[0].source_system,'LEGACY_MAPPING');
});

test('existing admin bridge remains gated and schema has append-only protections',()=>{
  const bridge=readFileSync(new URL('../src/features/admin/lynxBridge.js',import.meta.url),'utf8');
  const access=readFileSync(new URL('../src/features/admin/accessRoles.js',import.meta.url),'utf8');
  assert.match(bridge,/CHUCK_LYNX_ADMIN_WRITES_ENABLED/);
  assert.match(bridge,/CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED/);
  assert.match(access,/CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED/);
  const migration=readFileSync(new URL('../migrations/chuck-architecture-stage2-admin-event-001.sql',import.meta.url),'utf8');
  assert.match(migration,/trg_admin_event_no_update/);
  assert.match(migration,/trg_admin_event_no_delete/);
  assert.match(migration,/v_admin_history_unified_v1/);
  assert.doesNotMatch(migration,/\bDROP\s+TABLE\b/i);
});

test('operations contract separates permanent account ownership from meeting responsibility',()=>{
  const base={clientId:2001,userId:1001,sourceRecordId:'1057',
    roleCode:'PM',startsAt:'2026-11-20T10:00:00Z'};
  const assigned=operationalAssignment({...base,scope:'MEETING'});
  assert.equal(assigned.scope,'MEETING');
  assert.throws(()=>operationalAssignment({...base,scope:'CLIENT_ACCOUNT'}),
    /verified assignment evidence/);
  const ownership=operationalAssignment({...base,scope:'CLIENT_ACCOUNT',
    sourceEvidenceRef:'account_team_mapping:Acro'});
  assert.equal(ownership.scope,'CLIENT_ACCOUNT');
  assert.throws(()=>operationalAssignment({...base,scope:'MEETING',
    endsAt:'2026-11-19T10:00:00Z'}));
  const task=workflowTask({taskId:'followup-1',sourceRecordType:'MEETING',
    sourceRecordId:'1057',assigneeUserId:1001,clientId:2001,
    dueAt:'2026-11-21T10:00:00Z',attributes:{reminder:true}});
  assert.equal(task.status,'PENDING');
  const event=businessEvent({eventId:'qbo-review:1057',actorUserId:1001,
    entityType:'MEETING',entityId:'1057',eventType:'OUTCOME_RECORDED',
    occurredAt:'2026-11-20T10:00:00Z',attributes:{verdict:'Show'}});
  assert.equal(event.attributes.attributes.verdict,'Show');
});
