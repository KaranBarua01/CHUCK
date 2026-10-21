import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateIntelligence, assertIntelligence, IntelligenceValidationError,
        INTELLIGENCE_SCHEMA, INTELLIGENCE_CONTRACT_VERSION} from '../index.mjs';
const examples=['bremer-dynamis','bremer-fives','acro-specto','corey-avna'];
const load=name=>JSON.parse(readFileSync(new URL(`../examples/${name}.json`,import.meta.url),'utf8'));
const clone=name=>structuredClone(load(name));
const errors=d=>validateIntelligence(d).errors.join(' | ');
const mustFail=(d,fragment)=>{
  const r=validateIntelligence(d);
  assert.equal(r.ok,false,'invalid document unexpectedly passed');
  assert.match(r.errors.join(' | '),fragment);
};

test('CI-101: versioned contract, JSON schema shape, and all four real-world scenario fixtures',()=>{
  const schema=JSON.parse(readFileSync(new URL('../intelligence.schema.json',import.meta.url),'utf8'));
  assert.equal(schema.$schema,'https://json-schema.org/draft/2020-12/schema');
  assert.equal(INTELLIGENCE_SCHEMA,'CHUCK_INTELLIGENCE/v1');
  assert.equal(INTELLIGENCE_CONTRACT_VERSION,'1.0.0');
  for(const name of examples){
    const record=load(name),before=JSON.stringify(record);
    assert.equal(validateIntelligence(record).ok,true,`${name}: ${errors(record)}`);
    assert.equal(assertIntelligence(record),record);
    assert.equal(JSON.stringify(record),before,'validation must not change the source');
    assert.equal(record.processing.coverage.accounted_line_count,record.processing.coverage.source_line_count);
    assert.equal(record.scope.visibility,'client_private');
  }
});

test('CI-102: meeting identity reflects actual outcome, not scheduled meeting type',()=>{
  const d=load('bremer-dynamis');
  assert.equal(d.context.meeting_details.scheduled_type,'prospect_introduction');
  assert.equal(d.context.meeting_details.outcome,'no_show');
  assert(d.context.meeting_details.outcome_evidence_ids.length>0);
  assert(d.observations.some(o=>o.predicate==='attended_meeting' && o.value.kind==='boolean' && o.value.value===false));
  assert(!d.observations.some(o=>o.predicate==='confirmed_buyer_requirement'));
});

test('CI-103: future manufacturing attributes and new source kinds need no schema change',()=>{
  const d=clone('corey-avna');
  d.observations[0].attributes.new_polymer_material={'kind':'text','value':'Polyether ether ketone'};
  d.observations[0].attributes.dynamic_breakdown_voltage={'kind':'range','value':{'min':3500,'max':6000},'unit':'V','qualifier':'design target'};
  assert.deepEqual(validateIntelligence(d),{ok:true,errors:[]});
  // A non-Slack, non-meeting source still uses the same contract and ledger.
  d.source.system='market_report';
  d.source.locator={'document_key':'report-123'};
  d.source.record_id='report-123';
  d.context.kind='industry_report';
  d.context.meeting_details=null;
  d.context.client_entity_id=null;
  d.scope.visibility='internal_private';
  d.scope.client_id=null;
  assert.deepEqual(validateIntelligence(d),{ok:true,errors:[]});
});

test('CI-104: separate opportunity cases and conflicting technical fits in one meeting',()=>{
  const d=load('acro-specto');
  const b=d.business_cases.find(x=>x.id==='case_brackets');
  const t=d.business_cases.find(x=>x.id==='case_tubes');
  assert.equal(b.fit.status,'potential');
  assert.equal(t.fit.status,'negative');
  assert.notDeepEqual(b.observation_ids,t.observation_ids);
  assert(d.relationships.some(r=>r.predicate==='limits_order_size'));
  assert(d.observations.some(o=>o.predicate==='estimated_annual_demand' && o.value.qualifier==='approximately'));
});

test('CI-105: calculated scenarios cannot be presented as source-confirmed purchases',()=>{
  const d=load('corey-avna');
  const q=d.observations.find(o=>o.id==='obs_replacement_range');
  assert.equal(q.assertion_kind,'calculation');
  assert.equal(q.verification,'unverified');
  assert.equal(q.modality,'hypothetical');
  assert.deepEqual(q.value.value,{min:128,max:160});
  assert.deepEqual(q.derivation.input_observation_ids,['obs_machine_count','obs_cables_per_machine']);
  assert(!d.observations.some(o=>o.predicate==='confirmed_purchase_order'));
});

test('CI-105: all source lines including unknown material remain explicitly accounted for',()=>{
  for(const name of examples){
    const d=load(name);
    const count=d.source.units.reduce((n,m)=>n+m.line_count,0);
    assert.equal(d.segments.length,count);
    assert(d.unclassified.length>0,`fixture ${name} must exercise unknown information`);
    const ids=new Set(d.unclassified.flatMap(u=>u.segment_ids));
    assert.equal(ids.size,d.processing.coverage.unclassified_line_count);
    for(const s of d.segments.filter(s=>s.disposition==='unclassified'))assert(ids.has(s.id));
  }
});

test('CI-106: rejects unrelated versions, unknown properties and malformed source hashes',()=>{
  let d=clone('bremer-dynamis'); d.contract_version='2.0.0';mustFail(d,/contract_version/);
  d=clone('bremer-dynamis'); d.source.source_hash='123';mustFail(d,/source_hash/);
  d=clone('bremer-dynamis');d.secret_token='do not allow extra fields';mustFail(d,/secret_token/);
  d=clone('bremer-dynamis');d.observations[0].value={kind:'boolean',value:'not true'};mustFail(d,/value/);
  d=clone('bremer-dynamis');d.processing.processed_at='not a date';mustFail(d,/processed_at/);
});

test('CI-106: rejects missing or duplicated source lines, misleading coverage and unknown items',()=>{
  let d=clone('bremer-dynamis'); d.segments.pop();mustFail(d,/missing .* line|coverage/i);
  d=clone('bremer-dynamis'); d.segments.push(structuredClone(d.segments[0]));mustFail(d,/duplicate (ID|line)/i);
  d=clone('bremer-dynamis');d.processing.coverage.classified_line_count+=1;mustFail(d,/classified_line_count/);
  d=clone('bremer-dynamis');d.unclassified=[];mustFail(d,/unclassified line/);
  d=clone('bremer-dynamis');d.segments[1].end_offset=999999;mustFail(d,/invalid source text offsets/);
});

test('CI-106: enforces source evidence and correct source revisions',()=>{
  let d=clone('bremer-dynamis');d.observations[0].evidence_ids=[];mustFail(d,/require evidence/);
  d=clone('bremer-dynamis');d.observations[0].evidence_ids=['ev_unknown'];mustFail(d,/unknown evidence ID/);
  d=clone('bremer-dynamis');d.evidence[0].unit_version=12;mustFail(d,/selected source version/);
  d=clone('bremer-dynamis');d.evidence[0].end_offset=900;mustFail(d,/inside the source line/);
  d=clone('bremer-dynamis');d.context.meeting_details.outcome_evidence_ids=[];mustFail(d,/reported outcome must cite evidence/);
});

test('CI-106: validates link integrity, separate company cases, and scoped confidentiality',()=>{
  let d=clone('acro-specto');d.business_cases[1].supplier_entity_id='ent_nonexistent';mustFail(d,/unknown entities ID/);
  d=clone('acro-specto');d.business_cases[1].fit.basis_observation_ids=[];mustFail(d,/non-unknown fit/);
  d=clone('acro-specto');d.scope.client_id=null;mustFail(d,/client-private knowledge/);
  d=clone('acro-specto');d.scope.visibility='public';mustFail(d,/public evidence must not/);
  d=clone('acro-specto');d.entities[1].id='ent_client';mustFail(d,/duplicate ID/);
  d=clone('acro-specto');d.context.client_entity_id='ent_missing';mustFail(d,/unknown entities ID/);
});

test('CI-106: prevents impossible numeric ranges and unsupported certainty shortcuts',()=>{
  let d=clone('corey-avna');d.observations.find(o=>o.id==='obs_cables_per_machine').value.value.min=11;
  mustFail(d,/range minimum cannot exceed maximum/);
  d=clone('corey-avna');const obs=d.observations.find(o=>o.id==='obs_replacement_range');delete obs.derivation;
  mustFail(d,/calculation requires formula/);
  d=clone('corey-avna');d.observations.find(o=>o.id==='obs_replacement_range').verification='source_reported';
  mustFail(d,/cannot masquerade as source-reported/);
  d=clone('corey-avna');d.observations[0].attributes['__proto__']={kind:'text',value:'bad'};
  // Assign with defineProperty so the test exercises an actual own property.
  Object.defineProperty(d.observations[0].attributes,'__proto__',{value:{kind:'text',value:'bad'},enumerable:true,configurable:true});
  mustFail(d,/__proto__/);
});

test('CI-106: reports machine-readable validation errors without leaking extra source data',()=>{
  const d=clone('bremer-dynamis');d.context.kind=123;
  assert.throws(()=>assertIntelligence(d),error=>{
    assert(error instanceof IntelligenceValidationError);
    assert.equal(error.name,'IntelligenceValidationError');
    assert(error.errors.some(x=>x.includes('context.kind')));
    return true;
  });
});
