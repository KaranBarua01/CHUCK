/**
 * CHUCK Step 2: evidence-linked, deterministic Circleback intelligence.
 * Only processes data pre-authorized and assembled by a trusted caller.
 * Does not access Slack, R2, D1, queues, external APIs, AI or LLMs.
 */
import {assertIntelligence} from '../../../shared/intelligence-contract/v1/index.mjs';
import {prepareMeetingInput,normalizeLine,detectKind} from './parser.mjs';
import {matchedItems,uniqueProductMatches} from './registry.mjs';
import {classifyExplicitLine,actionCandidate} from './extractors.mjs';

export const ENGINE_RULESET_VERSION='1.0.0';
const CHUCK_USER='U0BQ8FXEX0E';
const counter=()=>{let n=0;return prefix=>prefix+'_'+String(++n).padStart(5,'0');};

function safeName(s){return String(s).trim().replace(/\s+/g,' ').slice(0,300);}
function ref(kind,id){return {kind,id};}
function appendUnique(a,value){if(!a.includes(value))a.push(value);}
function wordHeading(text){
  return normalizeLine(text).replace(/:\s*$/,'').slice(0,160);
}
function isMetadataLine(unit,index,text,rootTs){
  if(unit.userId===CHUCK_USER)return true;
  if(unit.unitId!==rootTs||index!==0)return false;
  return /<?https?:\/\/circleback\.ai\/meetings\//i.test(text);
}
function makeEngineState(prepared) {
  const {input,units,header,registry,processedAt,policyVersion}=prepared;
  const alloc=counter();
  const entities=[],evidence=[],segments=[],observations=[],relationships=[],business_cases=[],actions=[],signals=[],unclassified=[];
  const byName=new Map(),casesByKey=new Map(),sourceUnits=new Map(units.map(x=>[x.unitId,x]));
  function entity(kind,name,roles=[],aliases=[]){
    const clean=safeName(name);
    if(!clean)return null;
    const key=kind+'|'+clean.toLocaleLowerCase('en-US');
    if(byName.has(key)){
      const found=byName.get(key);
      for(const role of roles)appendUnique(found.roles,role);
      return found;
    }
    const e={id:alloc('ent'),kind,name:clean,aliases:[...aliases],roles:[...roles],attributes:{}};
    byName.set(key,e);entities.push(e);return e;
  }
  const client=entity('organization',header.clientName,['represented_client']);
  const buyer=entity('organization',header.counterpart,['counterparty','potential_buyer']);
  function businessCase(product) {
    if(!product)return null;
    if(casesByKey.has(product.key))return casesByKey.get(product.key);
    const productEntity=entity('component',product.name,[]);
    const c={
      id:alloc('case'),title:safeName(header.counterpart+' - '+product.name),
      buyer_entity_id:buyer.id,supplier_entity_id:client.id,product_entity_ids:[productEntity.id],
      observation_ids:[],evidence_ids:[],
      fit:{status:'unknown',basis_observation_ids:[],assessment_kind:'unassessed'}
    };
    casesByKey.set(product.key,c);business_cases.push(c);return c;
  }
  function getEvidence(seg,section,version) {
    if(seg.start_offset===seg.end_offset)return null;
    // Entire original source line is a valid exact evidence span; the original
    // raw body remains in private R2 and is not copied into this record.
    const ev={
      id:alloc('ev'),unit_id:seg.unit_id,unit_version:version,
      line_number:seg.line_number,start_offset:seg.start_offset,end_offset:seg.end_offset
    };
    if(section)ev.section=section.slice(0,160);
    evidence.push(ev);return ev;
  }
  function addObservation(spec,seg,ev,caseObj) {
    let subjectId;
    if(spec.subject==='client')subjectId=ref('entity',client.id);
    else if(spec.subject==='buyer')subjectId=ref('entity',buyer.id);
    else if(spec.subject==='case'&&caseObj)subjectId=ref('business_case',caseObj.id);
    else return null;
    const o={
      id:alloc('obs'),subject:subjectId,predicate:spec.predicate,value:spec.value,
      attributes:spec.attributes||{},assertion_kind:'source_reported',modality:spec.modality,
      polarity:spec.polarity,verification:'source_reported',lifecycle:'current',
      review_status:'pending',evidence_ids:[ev.id]
    };
    observations.push(o);
    appendUnique(seg.observation_ids,o.id);
    if(caseObj){
      appendUnique(caseObj.observation_ids,o.id);
      appendUnique(caseObj.evidence_ids,ev.id);
    }
    return o;
  }
  function addSignal(kind,label,obs,seg,ev,c) {
    const s={
      id:alloc('sig'),kind,label,business_case_id:c?.id??null,
      assertion_kind:'interpretation',basis_observation_ids:[obs.id],
      evidence_ids:[ev.id]
    };
    signals.push(s);appendUnique(seg.signal_ids,s.id);
  }
  function addRelationship(from,to,predicate,basis,seg,ev){
    const r={
      id:alloc('rel'),from,to,predicate,assertion_kind:'source_reported',
      modality:'explicit',evidence_ids:[ev.id],basis_observation_ids:basis.map(o=>o.id)
    };
    relationships.push(r);appendUnique(seg.relationship_ids,r.id);
  }
  function addAction(description,raw,seg,ev,c) {
    const match=raw.match(/<@([A-Z0-9]{5,40})(?:\|[^>]+)?>/);
    const assignee=match?entity('person','Slack user '+match[1],['action_owner']):null;
    const a={
      id:alloc('act'),description:safeName(description).slice(0,1000),
      status:'planned',owner_entity_id:assignee?.id??null,
      business_case_id:c?.id??null,depends_on_action_ids:[],evidence_ids:[ev.id]
    };
    actions.push(a);appendUnique(seg.action_ids,a.id);
    if(c)appendUnique(c.evidence_ids,ev.id);
  }
  let noShowEvidence=[],occurredEvidence=[],cancelledEvidence=[];
  for(const unit of units){
    let section='',sectionProduct=null;
    for(const line of unit.lines){
      const metadata=isMetadataLine(unit,line.lineNumber,line.raw,input.source.rootTs);
      const kind=metadata?'metadata':detectKind(line.raw,section);
      const seg={
        id:alloc('seg'),unit_id:unit.unitId,line_number:line.lineNumber,kind,
        start_offset:line.startOffset,end_offset:line.endOffset,
        disposition:'structural',entity_ids:[],observation_ids:[],relationship_ids:[],
        action_ids:[],signal_ids:[]
      };
      segments.push(seg);
      if(kind==='blank'||kind==='metadata')continue;
      if(kind==='heading'){
        section=wordHeading(line.raw);
        const products=uniqueProductMatches(section,registry);
        sectionProduct=products.length===1?products[0].item:null;
        continue;
      }
      const text=normalizeLine(line.raw);
      if(!text)continue;
      const info=classifyExplicitLine(text,header,registry,{sectionProduct});
      const materials=matchedItems(text,registry.materials);
      const processes=matchedItems(text,registry.processes);
      let effectiveProduct=info.product;
      // Section headings can provide product context only when unambiguous.
      if(!effectiveProduct&&info.productCount===0)effectiveProduct=sectionProduct;
      if(info.productCount>1)effectiveProduct=null;
      const c=info.claims.length||actionCandidate(text,section)?businessCase(effectiveProduct):null;
      const ev=getEvidence(seg,section,unit.version);
      const byPredicate=new Map();
      for(const spec of info.claims){
        // Attribute tags are literal matches on the same source line. They
        // describe the explicit requirement/capability only, not every other
        // observation that happened to appear on the same line.
        if(['buyer_requirement','client_requirement','manufacturing_capability',
            'manufacturing_limitation','material_specification'].includes(spec.predicate)){
          const attrs={};
          if(materials.length===1)attrs.material={kind:'text',value:materials[0].item.name};
          else if(materials.length>1)attrs.material={kind:'list',value:materials.map(x=>x.item.name)};
          if(processes.length)attrs.manufacturing_process=
            {kind:'list',value:processes.map(x=>x.item.name)};
          spec.attributes=attrs;
        }
        const obs=addObservation(spec,seg,ev,c);
        if(!obs)continue;
        byPredicate.set(spec.predicate,obs);
        if(spec.predicate==='buyer_requirement'&&c&&
           (obs.modality==='explicit'||obs.modality==='approximate'))
          addSignal('potential_demand','Explicitly reported buyer need',obs,seg,ev,c);
        if(spec.predicate==='commercial_negative_fit'&&c){
          addSignal('negative_fit','Reported commercial incompatibility',obs,seg,ev,c);
          c.fit={status:'negative',basis_observation_ids:[obs.id],assessment_kind:'source_reported'};
        }
        if(spec.predicate==='manufacturing_capability'&&c&&c.fit.status==='unknown')
          c.fit={status:'potential',basis_observation_ids:[obs.id],assessment_kind:'source_reported'};
        if(spec.predicate==='meeting_no_show'&&obs.modality==='explicit')noShowEvidence.push(ev.id);
        if(spec.predicate==='meeting_occurred')occurredEvidence.push(ev.id);
        if(spec.predicate==='meeting_cancelled')cancelledEvidence.push(ev.id);
      }
      if(actionCandidate(text,section)){
        // Keep source wording, remove Slack formatting but do not invent an owner
        // or deadline when the line does not state them.
        addAction(text,line.raw,seg,ev,c);
      }
      if(/\bbecause\b/i.test(text)&&byPredicate.has('typical_order_quantity')&&
          byPredicate.has('order_size_constraint')){
        const a=byPredicate.get('typical_order_quantity'),b=byPredicate.get('order_size_constraint');
        addRelationship(ref('observation',a.id),ref('observation',b.id),'explained_by',[a,b],seg,ev);
      }
      if(/\bbefore\b/i.test(text)&&byPredicate.has('nda_before_drawings')&&c){
        const a=byPredicate.get('nda_before_drawings');
        addRelationship(ref('observation',a.id),ref('business_case',c.id),
          'requires_nda_before_drawings',[a],seg,ev);
      }
      if(seg.observation_ids?.length||seg.relationship_ids?.length||
         seg.action_ids?.length||seg.signal_ids?.length){
        // Register matched materials/processes only when the source line has
        // an actual extracted observation or action; loose mentions do not
        // silently turn unknown lines into interpreted knowledge.
        for(const item of materials){
          const e=entity('material',item.item.name);
          if(e)appendUnique(seg.entity_ids,e.id);
        }
        for(const item of processes){
          const e=entity('manufacturing_process',item.item.name);
          if(e)appendUnique(seg.entity_ids,e.id);
        }
        seg.disposition='classified';
      }else{
        seg.disposition='unclassified';
        unclassified.push({id:alloc('uncl'),segment_ids:[seg.id],
          reason:info.productCount>1?'ambiguous':'unrecognized'});
      }
    }
  }
  const evidenceOutcome=(status,ids)=>{return {status,ids};};
  let actual=evidenceOutcome('unknown',[]);
  const reported=[
    {status:'no_show',ids:noShowEvidence},
    {status:'occurred',ids:occurredEvidence},
    {status:'cancelled',ids:cancelledEvidence}
  ].filter(x=>x.ids.length);
  if(reported.length===1)actual=reported[0];
  const sourceLineCount=units.reduce((n,u)=>n+u.lines.length,0);
  const countFor=kind=>segments.filter(s=>s.disposition===kind).length;
  const d={
    schema:'CHUCK_INTELLIGENCE/v1',contract_version:'1.0.0',
    scope:{client_id:input.clientId,visibility:'client_private',policy_version:policyVersion},
    source:{
      system:'circleback_slack_summary',record_id:input.meeting.id,
      locator:{
        workspace_id:input.source.workspaceId,channel_id:input.source.channelId,
        root_ts:input.source.rootTs
      },
      source_hash:input.source.sourceHash,
      source_version:input.source.sourceVersion,
      units:units.map(u=>({
        unit_id:u.unitId,version:u.version,content_hash:u.contentHash,
        text_length:u.text.length,line_count:u.lines.length
      }))
    },
    context:{
      kind:'meeting',title:header.title,client_entity_id:client.id,
      related_entity_ids:[buyer.id],
      meeting_details:{
        scheduled_type:header.scheduledType,
        outcome:actual.status,outcome_evidence_ids:actual.ids
      }
    },
    entities,evidence,segments,observations,relationships,business_cases,
    actions,signals,unclassified,
    processing:{
      method:'deterministic',ruleset_version:registry.version,
      status:unclassified.length||reported.length>1?'review_required':'validated',
      processed_at:processedAt,
      source_fingerprint_version:input.source.fingerprintVersion||'cb-source-v2-stable-block-ids',
      coverage:{
        source_line_count:sourceLineCount,accounted_line_count:segments.length,
        classified_line_count:countFor('classified'),
        unclassified_line_count:countFor('unclassified'),
        structural_line_count:countFor('structural')
      }
    }
  };
  return d;
}
/**
 * Input contains approved source metadata and full raw text per source unit.
 * All decision-making about whether client/source is authorized must still be
 * enforced by Data Engine (Step 3). This function ALSO checks first-slot client
 * title, trusted Circleback root actor and channel.
 */
export function processMeeting(input,options={}) {
  const document=makeEngineState(prepareMeetingInput(input,options));
  assertIntelligence(document);
  return document;
}
