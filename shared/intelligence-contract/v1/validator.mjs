/**
 * CHUCK no-AI intelligence v1 contract validation.
 *
 * Dependency-free ES module. Validates the published JSON Schema using only
 * the JSON Schema keywords deliberately present in intelligence.schema.json;
 * additionally validates IDs, references, provenance and complete line coverage.
 * No model, database, file system or network calls. Safe for a Worker bundle.
 */
import schema from './intelligence.schema.json' with {type:'json'};

export const INTELLIGENCE_SCHEMA = 'CHUCK_INTELLIGENCE/v1';
export const INTELLIGENCE_CONTRACT_VERSION = '1.0.0';

const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const obj = x => x!==null && typeof x==='object' && !Array.isArray(x);
const fmt = p => p || '$';
const rxCache=new Map();
function regex(pattern) {
  if(!rxCache.has(pattern)) rxCache.set(pattern,new RegExp(pattern));
  return rxCache.get(pattern);
}
function validDate(value) {
  if(typeof value!=='string'||!/^(\d{4})-(\d{2})-(\d{2})$/.test(value))return false;
  const [year,month,day]=value.split('-').map(Number);
  if(year<1000||month<1||month>12||day<1||day>31)return false;
  const d=new Date(Date.UTC(year,month-1,day));
  return d.getUTCFullYear()===year&&d.getUTCMonth()+1===month&&d.getUTCDate()===day;
}
function validDatetime(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return false;
  const [date,time]=value.split('T');
  if(!validDate(date))return false;
  const hh=Number(time.slice(0,2)),mm=Number(time.slice(3,5)),ss=Number(time.slice(6,8));
  if(hh>23||mm>59||ss>59)return false;
  const zone=time.match(/([+-])(\d{2}):(\d{2})$/);
  if(zone && (Number(zone[2])>23||Number(zone[3])>59))return false;
  return Number.isFinite(Date.parse(value));
}

/** Minimal, strict validator for the keywords USED IN this published schema. */
function checkSchema(spec,data,path,errors) {
  if (spec.$ref) {
    const prefix='#/$defs/';
    if(!spec.$ref.startsWith(prefix))throw new Error('Unsupported schema reference');
    const target=schema.$defs[spec.$ref.slice(prefix.length)];
    if(!target)throw new Error('Missing schema definition '+spec.$ref);
    return checkSchema(target,data,path,errors);
  }
  if(spec.allOf)for(const rule of spec.allOf)checkSchema(rule,data,path,errors);
  if(spec.oneOf) {
    const ok=spec.oneOf.reduce((n,r)=>{const e=[];checkSchema(r,data,path,e);return n+(e.length===0?1:0);},0);
    if(ok!==1)errors.push(`${fmt(path)}: expected exactly one allowed variant`);
    return;
  }
  if(own(spec,'const') && data!==spec.const)errors.push(`${fmt(path)}: expected constant ${JSON.stringify(spec.const)}`);
  if(spec.enum && !spec.enum.includes(data))errors.push(`${fmt(path)}: not a supported value`);
  if(spec.type) {
    const valid=spec.type==='object'?obj(data):spec.type==='array'?Array.isArray(data):
      spec.type==='integer'?Number.isInteger(data):spec.type==='number'?typeof data==='number'&&Number.isFinite(data):
      spec.type==='null'?data===null:typeof data===spec.type;
    if(!valid){errors.push(`${fmt(path)}: expected ${spec.type}`);return;}
  }
  if(typeof data==='string') {
    if(spec.minLength!==undefined && data.length<spec.minLength)errors.push(`${fmt(path)}: string too short`);
    if(spec.maxLength!==undefined && data.length>spec.maxLength)errors.push(`${fmt(path)}: string too long`);
    if(spec.pattern && !regex(spec.pattern).test(data))errors.push(`${fmt(path)}: invalid format`);
    if(spec.format==='date' && !validDate(data))errors.push(`${fmt(path)}: invalid ISO calendar date`);
    if(spec.format==='date-time' && !validDatetime(data))errors.push(`${fmt(path)}: invalid ISO date-time`);
  }
  if(typeof data==='number' && spec.minimum!==undefined && data<spec.minimum) errors.push(`${fmt(path)}: below minimum`);
  if(Array.isArray(data)) {
    if(spec.minItems!==undefined && data.length<spec.minItems)errors.push(`${fmt(path)}: insufficient entries`);
    if(spec.maxItems!==undefined && data.length>spec.maxItems)errors.push(`${fmt(path)}: too many entries`);
    if(spec.items)data.forEach((v,i)=>checkSchema(spec.items,v,`${path}[${i}]`,errors));
  }
  if(obj(data)) {
    if(spec.maxProperties!==undefined && Object.keys(data).length>spec.maxProperties)
      errors.push(`${fmt(path)}: too many properties`);
    if(spec.required)for(const key of spec.required)if(!own(data,key))errors.push(`${fmt(path)}.${key}: required`);
    if(spec.propertyNames)for(const key of Object.keys(data))checkSchema(spec.propertyNames,key,`${path}.${key}`,errors);
    for(const [key,value] of Object.entries(data)) {
      if(own(spec.properties||{},key))checkSchema(spec.properties[key],value,`${path}.${key}`,errors);
      else if(spec.additionalProperties===false)errors.push(`${fmt(path)}.${key}: unknown property`);
      else if(obj(spec.additionalProperties))checkSchema(spec.additionalProperties,value,`${path}.${key}`,errors);
    }
  }
}

const requiredArrays=['entities','evidence','segments','observations','relationships','business_cases','actions','signals','unclassified'];
function semanticChecks(d,errors) {
  const add=(path,message)=>errors.push(`${path}: ${message}`);
  const byType={};
  for(const type of requiredArrays){
    const map=new Map();
    for(const entry of d[type]){
      if(map.has(entry.id))add(`${type}.${entry.id}`,'duplicate ID');
      map.set(entry.id,entry);
    }
    byType[type]=map;
  }
  const kindMap={entity:'entities',business_case:'business_cases',observation:'observations',action:'actions',signal:'signals'};
  const checkRef=(type,id,path)=>{
    if(id!==null && id!==undefined && !byType[type]?.has(id))add(path,`unknown ${type} ID ${id}`);
  };
  const checkRefs=(type,ids,path)=>ids.forEach((id,i)=>checkRef(type,id,`${path}[${i}]`));
  const checkTarget=(r,path)=>checkRef(kindMap[r.kind],r.id,path);
  const refs=[...Object.values(byType)].flatMap(m=>[...m.keys()]);
  if(new Set(refs).size!==refs.length)add('ids','IDs must be unique across object kinds');

  const messages=new Map();
  for(const m of d.source.units){
    if(messages.has(m.unit_id))add('source.units',`duplicate message timestamp ${m.unit_id}`);
    messages.set(m.unit_id,m);
  }
  if(d.source.system==='circleback_slack_summary' && !messages.has(d.source.locator.root_ts))add('source.locator.root_ts','Slack root must appear in source.units');
  const scopedClient=d.context.client_entity_id===null?null:byType.entities.get(d.context.client_entity_id);
  checkRef('entities',d.context.client_entity_id,'context.client_entity_id');
  if(d.scope.visibility==='client_private' && !d.scope.client_id)add('scope.client_id','client-private knowledge must identify client');
  if(d.scope.visibility==='public' && d.scope.client_id!==null)add('scope.client_id','public evidence must not use private client scope');
  if(d.scope.visibility==='client_private' && !d.context.client_entity_id)add('context.client_entity_id','client scope must have represented client entity');
  if(scopedClient && !scopedClient.roles.includes('represented_client'))add('context.client_entity_id','entity must have represented_client role');
  checkRefs('entities',d.context.related_entity_ids,'context.related_entity_ids');
  if(d.context.kind==='meeting' && !d.context.meeting_details)add('context.meeting_details','meeting context needs meeting details');
  if(d.context.meeting_details){
    checkRefs('evidence',d.context.meeting_details.outcome_evidence_ids,'context.meeting_details.outcome_evidence_ids');
    if(!d.context.meeting_details.outcome_evidence_ids.length && d.context.meeting_details.outcome!=='unknown')add('context.meeting_details.outcome','reported outcome must cite evidence');
  }
  const segmentLines=new Map();
  const counters={classified:0,unclassified:0,structural:0};
  for(const [i,s] of d.segments.entries()){
    const path=`segments[${i}]`;
    const message=messages.get(s.unit_id);
    if(!message)add(path,`unknown message ${s.unit_id}`);
    else {
      if(s.line_number>=message.line_count)add(path+'.line_number','line beyond source line_count');
      if(s.end_offset>message.text_length || s.start_offset>s.end_offset)add(path,'invalid source text offsets');
    }
    const lineKey=JSON.stringify([s.unit_id,s.line_number]);
    if(segmentLines.has(lineKey))add(path,'duplicate line accounting');
    segmentLines.set(lineKey,s);
    const attached=['entity_ids','observation_ids','relationship_ids','action_ids','signal_ids'].reduce((n,key)=>n+(s[key]?.length||0),0);
    if(s.disposition==='classified' && attached===0)add(path,'classified line must identify what it contributed');
    if(s.disposition!=='classified' && attached>0)add(path,'nonclassified line cannot claim extracted information');
    for(const [key,type] of [['entity_ids','entities'],['observation_ids','observations'],['relationship_ids','relationships'],['action_ids','actions'],['signal_ids','signals']])checkRefs(type,s[key]||[],`${path}.${key}`);
    counters[s.disposition]++;
  }
  for(const m of d.source.units){
    for(let line=0;line<m.line_count;line++){
      if(!segmentLines.has(JSON.stringify([m.unit_id,line])))add('segments',`missing ${m.unit_id} line ${line}`);
    }
    const sorted=d.segments.filter(s=>s.unit_id===m.unit_id).sort((a,b)=>a.line_number-b.line_number);
    for(let j=1;j<sorted.length;j++)if(sorted[j].start_offset<sorted[j-1].end_offset)
      add('segments',`overlapping offsets in ${m.unit_id}`);
  }
  for(const [i,e] of d.evidence.entries()){
    const path=`evidence[${i}]`,m=messages.get(e.unit_id);
    if(!m){add(path,'references an unknown source message');continue;}
    if(e.unit_version!==m.version)add(path+'.unit_version','not the selected source version');
    const s=segmentLines.get(JSON.stringify([e.unit_id,e.line_number]));
    if(!s)add(path,'not linked to an accounted-for line');
    else if(e.start_offset<s.start_offset||e.end_offset>s.end_offset||e.start_offset>=e.end_offset)
      add(path,'span must be non-empty and inside the source line');
  }
  function requireEvidenceSameLine(attached,evidenceIds,path){
    if(!attached || !evidenceIds?.length)return;
    const linked=evidenceIds.some(id=>{
      const e=byType.evidence.get(id);
      return e&&e.unit_id===attached.unit_id&&e.line_number===attached.line_number;
    });
    if(!linked)add(path,'classified line lacks same-line evidence for its extracted object');
  }
  for(const [i,o] of d.observations.entries()){
    const path=`observations[${i}]`;
    checkTarget(o.subject,path+'.subject');
    checkRefs('evidence',o.evidence_ids,path+'.evidence_ids');
    if(o.assertion_kind==='source_reported'&&!o.evidence_ids.length)add(path,'reported observations require evidence');
    if(o.assertion_kind==='calculation'){
      if(!o.derivation)add(path,'calculation requires formula and input observation IDs');
      else checkRefs('observations',o.derivation.input_observation_ids,path+'.derivation.input_observation_ids');
      if(o.verification==='source_reported')add(path,'calculation cannot masquerade as source-reported fact');
    } else if(o.derivation)add(path,'derivation is reserved for calculations');
    if(o.assertion_kind==='interpretation'&&o.verification==='source_reported')add(path,'interpretation cannot masquerade as a source-reported fact');
  }
  for(const [i,r] of d.relationships.entries()){
    const path=`relationships[${i}]`;
    checkTarget(r.from,path+'.from');checkTarget(r.to,path+'.to');
    checkRefs('evidence',r.evidence_ids,path+'.evidence_ids');
    checkRefs('observations',r.basis_observation_ids,path+'.basis_observation_ids');
    if(!r.evidence_ids.length && !r.basis_observation_ids.length)add(path,'relationship requires supporting evidence or observations');
    if(r.assertion_kind==='source_reported'&&!r.evidence_ids.length)add(path,'reported relationships require direct evidence');
  }
  for(const [i,c] of d.business_cases.entries()){
    const path=`business_cases[${i}]`;
    checkRef('entities',c.buyer_entity_id,path+'.buyer_entity_id');
    checkRef('entities',c.supplier_entity_id,path+'.supplier_entity_id');
    checkRefs('entities',c.product_entity_ids,path+'.product_entity_ids');
    checkRefs('observations',c.observation_ids,path+'.observation_ids');
    checkRefs('evidence',c.evidence_ids,path+'.evidence_ids');
    checkRefs('observations',c.fit.basis_observation_ids,path+'.fit.basis_observation_ids');
    if(c.fit.status!=='unknown'&&!c.fit.basis_observation_ids.length)add(path+'.fit','non-unknown fit must name supporting observations');
    if(c.fit.status==='unknown'&&c.fit.assessment_kind!=='unassessed')add(path+'.fit','unknown fit should be unassessed');
  }
  for(const [i,a] of d.actions.entries()){
    const path=`actions[${i}]`;
    checkRef('entities',a.owner_entity_id,path+'.owner_entity_id');
    checkRef('business_cases',a.business_case_id,path+'.business_case_id');
    checkRefs('actions',a.depends_on_action_ids,path+'.depends_on_action_ids');
    checkRefs('evidence',a.evidence_ids,path+'.evidence_ids');
    if(a.depends_on_action_ids.includes(a.id))add(path,'action cannot depend on itself');
  }
  for(const [i,s] of d.signals.entries()){
    const path=`signals[${i}]`;
    checkRef('business_cases',s.business_case_id,path+'.business_case_id');
    checkRefs('observations',s.basis_observation_ids,path+'.basis_observation_ids');
    checkRefs('evidence',s.evidence_ids,path+'.evidence_ids');
    if(!s.basis_observation_ids.length&&!s.evidence_ids.length)add(path,'signal must cite observation or evidence');
    if(s.assertion_kind==='source_reported'&&!s.evidence_ids.length)add(path,'source-reported signal requires source evidence');
  }
  const unclassifiedSegments=new Set();
  for(const [i,u] of d.unclassified.entries())for(const segId of u.segment_ids){
    const seg=byType.segments.get(segId);
    if(!seg)add(`unclassified[${i}]`,`unknown segment ${segId}`);
    else if(seg.disposition!=='unclassified')add(`unclassified[${i}]`,`segment ${segId} is not unclassified`);
    if(unclassifiedSegments.has(segId))add(`unclassified[${i}]`,`duplicate unclassified segment ${segId}`);
    unclassifiedSegments.add(segId);
  }
  for(const s of d.segments)if(s.disposition==='unclassified'&&!unclassifiedSegments.has(s.id))
    add('unclassified',`unclassified line ${s.id} is not preserved in the review queue`);
  // Cross-field validity not expressible in the deliberately compact schema.
  function checkAttributes(attributes,path){
    for(const [key,val] of Object.entries(attributes||{})){
      if(val.kind==='range' && val.value.min>val.value.max)add(`${path}.${key}`,'range minimum cannot exceed maximum');
    }
  }
  for(const [i,o] of d.observations.entries()){
    checkAttributes({value:o.value},`observations[${i}]`);
    checkAttributes(o.attributes,`observations[${i}].attributes`);
    if(o.temporal?.valid_from && o.temporal?.valid_to && o.temporal.valid_from>o.temporal.valid_to)
      add(`observations[${i}].temporal`,'valid_from must not follow valid_to');
  }
  for(const [i,e] of d.entities.entries())checkAttributes(e.attributes,`entities[${i}].attributes`);
  const stats=d.processing.coverage;
  const expected={source_line_count:d.source.units.reduce((n,m)=>n+m.line_count,0),accounted_line_count:d.segments.length,
    classified_line_count:counters.classified,unclassified_line_count:counters.unclassified,structural_line_count:counters.structural};
  for(const [key,value] of Object.entries(expected))if(stats[key]!==value)add(`processing.coverage.${key}`,`expected ${value}`);
  if(stats.accounted_line_count!==stats.source_line_count)add('processing.coverage','missing source lines');
  // Ensure each classified segment really links to evidence on the same line.
  for(const [i,s] of d.segments.entries())if(s.disposition==='classified'){
    for(const [field,type] of [['observation_ids','observations'],['relationship_ids','relationships'],['action_ids','actions'],['signal_ids','signals']])
      for(const id of s[field]||[])requireEvidenceSameLine(s,byType[type].get(id)?.evidence_ids,`segments[${i}].${field}`);
  }
}

/**
 * @param {unknown} document - parsed JSON from an authorized source
 * @returns {{ok:boolean, errors:string[]}}
 */
export function validateIntelligence(document) {
  const errors=[];
  checkSchema(schema,document,'$',errors);
  if(errors.length===0)semanticChecks(document,errors);
  return {ok:errors.length===0,errors};
}
export class IntelligenceValidationError extends Error {
  constructor(errors) {
    super('CHUCK_INTELLIGENCE_V1_INVALID: '+errors.join('; '));
    this.name='IntelligenceValidationError';this.errors=errors;
  }
}
/** Throws with structured errors if invalid; returns the untouched input if valid. */
export function assertIntelligence(document) {
  const result=validateIntelligence(document);
  if(!result.ok)throw new IntelligenceValidationError(result.errors);
  return document;
}
