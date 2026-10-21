import test from 'node:test';
import assert from 'node:assert/strict';
import {processMeeting,ENGINE_RULESET_VERSION} from '../src/intelligence/engine.mjs';
import {validateIntelligence} from '../../shared/intelligence-contract/v1/index.mjs';
import {DEFAULT_REGISTRY} from '../src/intelligence/registry.mjs';

const root='1792512642.852499';
const reply='1792512642.950459';
const hex=x=>x.repeat(64);
const SRC_USER='U0B4Q20EP71';
const other='U1234567890';
function fixture(title,text,clientId='bremer'){
  return {
    clientId,meeting:{id:'cb_test_fixture_00001',title},
    source:{
      system:'circleback_slack_summary',workspaceId:'T0AGTJJ2562',
      channelId:'C0BMTE5G97D',rootTs:root,sourceHash:hex('a'),
      sourceVersion:1,fingerprintVersion:'cb-source-v2-stable-block-ids',
      units:[
        {unitId:root,version:1,contentHash:hex('b'),
          text:'<https://circleback.ai/meetings/test|*'+title+'*>',userId:SRC_USER},
        {unitId:reply,version:1,contentHash:hex('c'),
          threadTs:root,text,userId:other}
      ]
    }
  };
}
const now={processedAt:'2026-10-21T10:00:00Z'};
const acro={...now,approvedClients:{acro:['Acro Industries']}};
const corey={...now,approvedClients:{corey:['Corey Associates']}};
function predicates(doc){return doc.observations.map(x=>x.predicate);}
function valid(doc){
  const check=validateIntelligence(doc);
  assert.equal(check.ok,true,check.errors.join('\n'));
  assert.equal(doc.processing.coverage.source_line_count,doc.segments.length);
  assert.equal(doc.processing.coverage.accounted_line_count,doc.segments.length);
}

test('CI-201/205: no-show is NOT a substantive introduction or a buyer requirement',()=>{
  const f=fixture('Bremer <> Dynamis Power Solutions - Introduction',
    '*Overview*\n• The intro call did not happen because Corey did not join and did not pick up\n'+
    '• InsideJob booked 4 prospects this week for Bremer\n'+
    "• Bremer hasn't received its first PO yet\n\n"+
    '*Action Items*\n<@U0BFWF3T0H5>: *Reschedule the intro call with Corey*');
  const d=processMeeting(f,now);valid(d);
  assert.equal(d.context.meeting_details.scheduled_type,'prospect_introduction');
  assert.equal(d.context.meeting_details.outcome,'no_show');
  assert(d.context.meeting_details.outcome_evidence_ids.length);
  assert(predicates(d).includes('meeting_no_show'));
  assert(predicates(d).includes('prospects_booked'));
  assert(predicates(d).includes('purchase_order_not_received'));
  assert(!predicates(d).includes('buyer_requirement'));
  assert.equal(d.actions.length,1);
  assert(d.actions[0].owner_entity_id);
  assert.equal(d.business_cases.length,0);
});

test('CI-203/204: separate positive and negative product cases, preserve cause',()=>{
  const f=fixture('Acro Industries <> Specto Technology - Introduction',
    '*Overview*\n'+
    '• Specto Technology needs aluminum mounting brackets for 150-watt solar panels\n'+
    '• Specto Technology uses approximately 400 brackets annually\n'+
    '• Specto Technology purchases 100 brackets per order because warehouse capacity is limited\n'+
    "• Existing supplier's brackets often fail to fit the solar panel\n"+
    '• Acro Industries can manufacture aluminum brackets\n'+
    '• Specto Technology needs round steel pipes for equipment\n'+
    '• Acro Industries cannot manufacture round tubing in-house\n'+
    '• Outsourcing with markup makes Acro Industries uncompetitive for round steel pipes',
    'acro');
  const d=processMeeting(f,acro);valid(d);
  assert.equal(d.business_cases.length,2);
  const bracket=d.business_cases.find(x=>x.title.includes('brackets'));
  const pipe=d.business_cases.find(x=>x.title.includes('pipes'));
  assert(bracket&&pipe);
  assert.equal(bracket.fit.status,'potential');
  assert.equal(pipe.fit.status,'negative');
  assert(!bracket.observation_ids.some(id=>pipe.observation_ids.includes(id)));
  assert(predicates(d).includes('annual_quantity'));
  assert(predicates(d).includes('typical_order_quantity'));
  assert(d.relationships.some(x=>x.predicate==='explained_by'));
  assert(predicates(d).includes('commercial_negative_fit'));
  assert(d.signals.some(s=>s.kind==='negative_fit'&&s.business_case_id===pipe.id));
  assert(d.signals.some(s=>s.kind==='potential_demand'&&s.business_case_id===bracket.id));
  assert.equal(d.context.meeting_details.outcome,'unknown');
});

test('CI-203: connector configuration, ranges, MOQ, and nda do not become a PO',()=>{
  const f=fixture('Corey Associates <> AVNA - Introduction',
    '*Cable Requirements*\n'+
    '• AVNA needs high-flex cable assemblies for 16 machines\n'+
    '• 8-10 cables per machine require frequent flexing\n'+
    '• Cable lengths are 5-6 feet\n'+
    '• DB25/DB15 to LEMO and LEMO to LEMO cable connectors were discussed\n'+
    '• NDA is required before cable drawings\n'+
    '• Material minimum order of 1,000 feet of cable\n'+
    '• AVNA is considering a blanket purchase order\n'+
    '• Cable replacement timing is still uncertain',
    'corey');
  const d=processMeeting(f,corey);valid(d);
  assert(predicates(d).includes('machines_affected'));
  assert(predicates(d).includes('cables_per_machine'));
  assert(predicates(d).includes('cable_length_range'));
  assert(predicates(d).includes('connector_configuration'));
  assert(predicates(d).includes('minimum_order_quantity'));
  assert(predicates(d).includes('nda_before_drawings'));
  assert(predicates(d).includes('blanket_order_under_consideration'));
  assert(!predicates(d).includes('purchase_order_confirmed'));
  assert(!predicates(d).includes('hypothetical_full_replacement_quantity'));
  assert(d.relationships.some(r=>r.predicate==='requires_nda_before_drawings'));
  assert.equal(d.business_cases.length,1);
  assert(d.observations.filter(x=>x.predicate==='blanket_order_under_consideration')
    .every(x=>x.modality==='hypothetical'));
});

test('CI-204: a manufacturing limitation is NOT automatically a definitive negative fit',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '*Machining Needs*\n'+
    '• Fives rarely buys aluminum castings\n'+
    '• Fives requires cylindrical ID/OD grinding\n'+
    '• Bremer cannot provide cylindrical grinding');
  const d=processMeeting(f,now);valid(d);
  assert(predicates(d).includes('low_or_no_demand'));
  assert(predicates(d).includes('buyer_requirement'));
  assert(predicates(d).includes('manufacturing_limitation'));
  const grind=d.business_cases.find(x=>x.title.includes('grinding'));
  assert(grind);
  assert.equal(grind.fit.status,'unknown');
  assert(!d.signals.some(x=>x.kind==='negative_fit'));
});

test('CI-205/206: unrecognized substantive lines remain accounted and source-linked',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '*Overview*\nThe procurement landscape may shift in ways not yet defined.\n\n'+
    '• Fives needs cylindrical grinding');
  const d=processMeeting(f,now);valid(d);
  assert(d.unclassified.length>=1);
  const unknown=d.unclassified.flatMap(u=>u.segment_ids);
  assert(unknown.every(id=>d.segments.find(s=>s.id===id)?.disposition==='unclassified'));
  assert.equal(d.processing.status,'review_required');
  assert.equal(d.source.units.reduce((n,u)=>n+u.line_count,0),d.segments.length);
});

test('CI-201: exact original UTF-16 offsets and CRLF line accounting',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '*Overview*\r\n• Fives needs grinding 😀\r\n\r\nUnknown line');
  const d=processMeeting(f,now);valid(d);
  const text=f.source.units[1].text;
  const lines=text.split('\n');
  const segs=d.segments.filter(s=>s.unit_id===reply);
  assert.equal(segs.length,lines.length);
  for(const seg of segs)assert.equal(text.slice(seg.start_offset,seg.end_offset),lines[seg.line_number]);
  for(const ev of d.evidence)if(ev.unit_id===reply){
    const seg=segs.find(s=>s.line_number===ev.line_number);
    assert(ev.start_offset>=seg.start_offset&&ev.end_offset<=seg.end_offset);
  }
});

test('CI-202: registration of a new component works without changing contract',()=>{
  const registry={...DEFAULT_REGISTRY,version:'1.0.1',products:[
    ...DEFAULT_REGISTRY.products,
    {key:'ceramic_rotor',name:'ceramic rotor',aliases:['ceramic rotor','ceramic rotors']}
  ]};
  const f=fixture('Bremer <> Fives - Introduction',
    '*New Requirements*\n• Fives needs ceramic rotors');
  const d=processMeeting(f,{...now,registry});valid(d);
  assert(d.entities.some(e=>e.name==='ceramic rotor'));
  assert(d.business_cases.some(c=>c.title.includes('ceramic rotor')));
  assert(predicates(d).includes('buyer_requirement'));
  assert.equal(d.processing.ruleset_version,'1.0.1');
});

test('CI-201: unapproved client, spoofed sender and wrong channel fail closed',()=>{
  const good=fixture('Bremer <> Fives - Introduction','• Fives needs castings');
  assert.throws(()=>processMeeting({...good,clientId:'corey'},now),/CLIENT_NOT_APPROVED/);
  assert.throws(()=>processMeeting({...good,meeting:{...good.meeting,title:'Acro Industries <> Fives - Introduction'}},now),/CLIENT_HEADER_MISMATCH/);
  assert.throws(()=>processMeeting({...good,source:{...good.source,channelId:'CWRONG'}},now),/SOURCE_SCOPE_REJECTED/);
  const units=good.source.units.map(u=>({...u}));
  units[0].userId='UFAKE';units[0].botId='BFAKE';
  assert.throws(()=>processMeeting({...good,source:{...good.source,units}},now),/UNTRUSTED_ROOT_SENDER/);
});

test('CI-201: source message collisions, cross-thread content and oversize input fail',()=>{
  const f=fixture('Bremer <> Fives - Introduction','• Fives needs castings');
  assert.throws(()=>processMeeting({...f,source:{...f.source,units:[...f.source.units,f.source.units[1]]}},now),/INVALID_SOURCE_UNIT/);
  const wrong=f.source.units.map(u=>({...u}));wrong[1].threadTs='1792500000.123456';
  assert.throws(()=>processMeeting({...f,source:{...f.source,units:wrong}},now),/CROSS_THREAD_UNIT/);
  const huge=f.source.units.map(u=>({...u}));huge[1].text='x'.repeat(2_000_001);
  assert.throws(()=>processMeeting({...f,source:{...f.source,units:huge}},now),/SOURCE_TOO_LARGE/);
});

test('CI-207: same evidence and ruleset produce identical JSON',()=>{
  const f=fixture('Bremer <> Fives - Introduction','*Overview*\n• Fives needs castings');
  const a=processMeeting(f,now),b=processMeeting(f,now);valid(a);valid(b);
  assert.deepEqual(a,b);
  assert.equal(a.processing.ruleset_version,ENGINE_RULESET_VERSION);
  assert.equal(a.processing.method,'deterministic');
});

test('CI-206: human Slack replies are accounted, CHUCK confirmations are structural',()=>{
  const f=fixture('Bremer <> Fives - Introduction','*Overview*\n• Fives requires cylindrical grinding');
  f.source.units.push({
    unitId:'1792512643.000004',version:1,contentHash:hex('d'),
    threadTs:root,userId:'U0BQ8FXEX0E',
    text:'CHUCK processed and saved to database\nID: 123'
  });
  const d=processMeeting(f,now);valid(d);
  assert.equal(d.segments.filter(s=>s.unit_id==='1792512643.000004').length,2);
  assert(d.segments.filter(s=>s.unit_id==='1792512643.000004').every(s=>s.disposition==='structural'));
  assert(predicates(d).includes('buyer_requirement'));
});

test('CI-204: multiple components in one sentence do not create invented fits',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '• Fives needs brackets and round tubing, commercial details still unclear');
  const d=processMeeting(f,now);valid(d);
  assert.equal(d.business_cases.length,0);
  assert.equal(d.observations.length,0);
  assert.equal(d.unclassified.length,1);
});

test('CI-207: engine uses no remote inference service or model calls',()=>{
  const f=fixture('Bremer <> Fives - Introduction','• Fives needs castings');
  const old=globalThis.fetch;
  try{
    globalThis.fetch=()=>{throw new Error('NETWORK_CALL_FORBIDDEN');};
    const d=processMeeting(f,now);valid(d);
    assert(d.processing.method==='deterministic');
  }finally{globalThis.fetch=old;}
});

test('CI-202/203: recognized materials and processes become source-linked entities and typed attributes',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '*Manufacturing Needs*\n• Fives requires cast iron castings with CNC machining');
  const d=processMeeting(f,now);valid(d);
  assert(d.entities.some(e=>e.kind==='material'&&e.name==='cast iron'));
  assert(d.entities.some(e=>e.kind==='manufacturing_process'&&e.name==='CNC machining'));
  const need=d.observations.find(o=>o.predicate==='buyer_requirement');
  assert(need);
  assert.deepEqual(need.attributes.material,{kind:'text',value:'cast iron'});
  assert(need.attributes.manufacturing_process.value.includes('CNC machining'));
  const line=d.segments.find(seg=>seg.observation_ids?.includes(need.id));
  assert(line.entity_ids?.length>=2);
});

test('CI-203: a hypothetical requirement is not silently promoted into confirmed demand',()=>{
  const f=fixture('Bremer <> Fives - Introduction',
    '*Planning*\n• Fives may need aluminum castings for a future prototype');
  const d=processMeeting(f,now);valid(d);
  const need=d.observations.find(o=>o.predicate==='buyer_requirement');
  assert(need);
  assert.equal(need.modality,'hypothetical');
  assert.equal(need.verification,'source_reported');
  assert(!d.signals.some(x=>x.kind==='potential_demand'));
  assert.equal(d.context.meeting_details.outcome,'unknown');
});
