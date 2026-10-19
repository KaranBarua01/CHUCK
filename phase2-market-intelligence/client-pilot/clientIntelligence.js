// CHUCK client intelligence pilot: a deterministic, offline, PUBLIC-SOURCE-ONLY
// research organizer. No LLM, live fetch, contact harvest, D1 or deployment.
export const PILOT_SCHEMA = 'chuck-client-intelligence-pilot-v1';
const CAPABILITIES = new Set([
  'aluminum_sand_casting','green_sand_molding','air_set_molding','core_making',
  'cnc_on_castings','cast_iron_sand_casting','cylindrical_grinding',
  'standalone_contract_machining','metal_fabrication'
]);
const MATERIALS = new Set(['aluminum','cast_iron','steel','unknown']);
const PROCESSES = new Set([...CAPABILITIES,'unknown']);
const ALIGNMENTS = new Set(['direct','adjacent','weak','unknown']);
const PRIVATE_KEYS = /(?:rfq|purchaseorder|drawing|nda|transcript|meetingnotes|contactemail|personname|quotedprice|confidential)/i;
const UTC_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z][a-z0-9-]{2,59}$/;
const SAFE_TEXT = /^[^\u0000-\u001f\u007f<>]{1,500}$/u;

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}
function exact(object, keys, where) {
  assert(object !== null && typeof object === 'object' && !Array.isArray(object),
    where + ' must be a plain object');
  const received = Object.keys(object);
  assert(received.length === keys.length && received.every(key => keys.includes(key)),
    where + ' has missing or unexpected fields (restricted data is forbidden)');
  assert(!received.some(key => PRIVATE_KEYS.test(key)), where + ' contains private data keys');
}
function short(value, where, limit=240) {
  assert(typeof value === 'string' && value.length >= 1 && value.length <= limit &&
    value === value.trim() && SAFE_TEXT.test(value), 'Invalid ' + where);
  return value;
}
function slug(value, where) {
  assert(typeof value === 'string' && ID.test(value), 'Invalid ' + where);
  return value;
}
function day(value, where) {
  assert(typeof value === 'string' && UTC_DAY.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value,
    'Invalid ' + where);
  return value;
}
function sourceUrl(raw, where) {
  short(raw, where, 400);
  let parsed;
  try { parsed = new URL(raw); } catch { throw new TypeError('Invalid ' + where); }
  assert(parsed.protocol === 'https:' && !parsed.username && !parsed.password &&
    !parsed.port && !parsed.hash && parsed.href === raw &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(parsed.hostname) &&
    !/\.local$|\.internal$|\.test$|\.invalid$|\.localhost$/.test(parsed.hostname) &&
    !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(parsed.hostname) &&
    ![...parsed.searchParams.keys()].some(k => /token|secret|key|auth|password/i.test(k)),
    'Unsafe public HTTPS source URL');
  return raw;
}
function list(raw, where, limit, validate) {
  assert(Array.isArray(raw) && raw.length <= limit, 'Invalid ' + where + ' list');
  const values = raw.map((v,i) => validate(v, where + '[' + i + ']'));
  assert(new Set(values.map(v => typeof v === 'string' ? v : JSON.stringify(v))).size === values.length,
    'Duplicate ' + where);
  return values;
}
function enums(value, group, where) {
  assert(group.has(value), 'Unsupported ' + where);
  return value;
}
export function validateClientPilot(input) {
  exact(input, ['schemaVersion','asOf','dataHandling','client','signals','campaigns'], 'pilot');
  assert(input.schemaVersion === PILOT_SCHEMA, 'Unsupported pilot schema');
  const asOf = day(input.asOf, 'asOf');
  exact(input.dataHandling, ['mode','containsRestrictedRecords'], 'dataHandling');
  assert(input.dataHandling.mode === 'public_sources_only' &&
    input.dataHandling.containsRestrictedRecords === false,
    'Only restricted-data-free public-source pilots are allowed');
  const c = input.client;
  exact(c, ['id','name','manufacturingCountry','manufacturingRegion','materials','capabilities',
    'unsupportedServices','sourceUrls'], 'client');
  slug(c.id, 'client ID'); short(c.name,'client name');
  short(c.manufacturingCountry,'country',60);
  short(c.manufacturingRegion,'manufacturing region',80);
  const materials = list(c.materials, 'client materials', 8,
    (v,where) => enums(v, MATERIALS, where));
  const capabilities = list(c.capabilities, 'client capabilities', 15,
    (v,where) => enums(v, CAPABILITIES, where));
  const unsupported = list(c.unsupportedServices, 'unsupported services', 10,
    (v,where) => enums(v, CAPABILITIES, where));
  assert(materials.length > 0 && capabilities.length > 0, 'Client capabilities and materials required');
  assert(!capabilities.some(v => unsupported.includes(v)), 'Capability and exclusion conflict');
  const clientSources = list(c.sourceUrls, 'client sourceUrls', 6,
    (v,where) => sourceUrl(v,where));
  assert(clientSources.length > 0, 'Client public source required');
  const signals = list(input.signals, 'signals', 12, (s,where) => {
    exact(s, ['id','company','industry','publishedAt','publisher','sourceUrl','announcement',
      'hypothesis','alignment','buyerRequirement','discoveryQuestions','sdrQuestion'], where);
    slug(s.id, where + ' ID');
    short(s.company,where + ' company',100);
    short(s.industry,where + ' industry',100);
    day(s.publishedAt,where + ' published date');
    assert(s.publishedAt <= asOf, 'Future evidence not permitted');
    short(s.publisher,where + ' publisher',100);
    sourceUrl(s.sourceUrl,where + ' source');
    short(s.announcement,where + ' announcement',500);
    short(s.hypothesis,where + ' hypothesis',500);
    enums(s.alignment, ALIGNMENTS, where + ' alignment');
    exact(s.buyerRequirement,['material','process','directlyConfirmed'],where + ' buyerRequirement');
    enums(s.buyerRequirement.material,MATERIALS,where + ' material');
    enums(s.buyerRequirement.process,PROCESSES,where + ' process');
    assert(typeof s.buyerRequirement.directlyConfirmed === 'boolean',
      'Buyer requirement confirmation must be boolean');
    const qs = list(s.discoveryQuestions,where + ' discoveryQuestions',4,
      (v,w) => short(v,w,240));
    assert(qs.length > 0, 'At least one discovery question required');
    short(s.sdrQuestion,where + ' SDR question',240);
    return s;
  });
  assert(signals.length > 0, 'At least one sourced public signal required');
  assert(new Set(signals.map(s=>s.id)).size === signals.length, 'Duplicate signal ID');
  const campaigns = list(input.campaigns, 'campaigns', 12, (item,where) => {
    exact(item,['id','name','targetIndustries','targetProcesses'],where);
    slug(item.id,where + ' ID'); short(item.name,where + ' name',120);
    assert(list(item.targetIndustries,where + ' sectors',8,
      (v,w) => short(v,w,100)).length > 0, 'Campaign industry required');
    list(item.targetProcesses,where + ' processes',8,
      (v,w)=>enums(v, CAPABILITIES,w));
    return item;
  });
  assert(new Set(campaigns.map(c=>c.id)).size === campaigns.length,'Duplicate campaign ID');
  // Return a clone: callers cannot mutate the validated original through our result.
  return JSON.parse(JSON.stringify(input));
}
function assessSignal(client, signal, campaigns, asOf) {
  const b = signal.buyerRequirement;
  const blocks = [];
  if (b.material !== 'unknown' && !client.materials.includes(b.material))
    blocks.push('Requested material is outside the documented client material set');
  if (b.process !== 'unknown' &&
     (!client.capabilities.includes(b.process) || client.unsupportedServices.includes(b.process)))
    blocks.push('Requested production process is not an available client capability');
  const daysOld = Math.floor((Date.parse(asOf + 'T00:00:00Z') -
    Date.parse(signal.publishedAt + 'T00:00:00Z')) / 86400000);
  const freshness = daysOld <= 90 ? 'recent' : daysOld <= 180 ? 'developing' : 'older';
  const status = blocks.length > 0 ? 'technical_mismatch' :
    b.directlyConfirmed && b.material !== 'unknown' && b.process !== 'unknown'
      ? 'technical_candidate_unqualified' : 'public_signal_unqualified';
  let priority = 'hold';
  if (status !== 'technical_mismatch') {
    if (signal.alignment === 'direct' || signal.alignment === 'adjacent')
      priority = freshness === 'recent' ? 'investigate_first' : 'investigate_later';
    else priority = 'watch_only';
  }
  const matchingCampaigns = (status === 'technical_mismatch' ? [] : campaigns.filter(c =>
    c.targetIndustries.includes(signal.industry) &&
    c.targetProcesses.every(p => client.capabilities.includes(p) &&
      !client.unsupportedServices.includes(p)) &&
    (b.process === 'unknown' || c.targetProcesses.length === 0 ||
      c.targetProcesses.includes(b.process))))
    .map(c => ({
      id:c.id,name:c.name,
      assessment:'industry_and_process_metadata_overlap_only',
      caution:'Not a campaign recommendation; buyer demand, campaign effectiveness and qualification are unverified.'
    }));
  const caveats = [
    'This announcement establishes the publisher statement, not a purchase need or open RFQ.',
    'A Qualified Business Opportunity has NOT been established.'
  ];
  if (b.material === 'unknown' || b.process === 'unknown')
    caveats.push('Material and/or required production process has not been established.');
  if (!b.directlyConfirmed)
    caveats.push('The potential buyer has not directly confirmed the relevant requirement.');
  if (freshness === 'older')
    caveats.push('The announcement is older than 180 days; refresh the current project status.');
  return {
    id:signal.id, company:signal.company, industry:signal.industry,
    publishedAt:signal.publishedAt, publisher:signal.publisher, sourceUrl:signal.sourceUrl,
    announcement:signal.announcement, hypothesis:signal.hypothesis,
    evidenceStatus:'public_publisher_statement_not_buyer_demand',
    analystAlignment:signal.alignment,
    buyerRequirement:{...b},
    technicalFit:status, blocks, freshness, daysOld, researchPriority:priority,
    discoveryQuestions:[...signal.discoveryQuestions],
    sdrConversationQuestion:signal.sdrQuestion,
    campaignAssessment:campaigns.length
      ? (matchingCampaigns.length ? 'provisional_topic_overlap' : 'no_matching_metadata')
      : 'campaign_history_not_supplied',
    matchingCampaigns, caveats,
    qualifiedBusinessOpportunity:false
  };
}
const PRIORITY_ORDER = Object.freeze({
  investigate_first:0, investigate_later:1, watch_only:2, hold:3
});
export function buildClientPilot(input) {
  const data = validateClientPilot(input);
  const candidates = data.signals.map(s =>
    assessSignal(data.client,s,data.campaigns,data.asOf))
    .sort((a,b) => PRIORITY_ORDER[a.researchPriority]-PRIORITY_ORDER[b.researchPriority] ||
      a.daysOld-b.daysOld || a.id.localeCompare(b.id));
  const top = candidates.find(s=>s.researchPriority==='investigate_first');
  return {
    version:PILOT_SCHEMA, generatedFor:data.asOf,
    mode:'offline_public_source_manual_analysis',
    boundaries:{
      externalRequests:0, aiCalls:0, databaseWrites:0, productionDeployments:0,
      confidentialDocuments:0, confirmedQbos:0,
      statement:'This is an offline research pilot, NOT autonomous intelligence, verified procurement intent or a QBO.'
    },
    client:{
      name:data.client.name,
      manufacturingCountry:data.client.manufacturingCountry,
      manufacturingRegion:data.client.manufacturingRegion,
      capabilities:[...data.client.capabilities],
      materials:[...data.client.materials],
      unsupportedServices:[...data.client.unsupportedServices],
      publicSources:[...data.client.sourceUrls]
    },
    prospects:candidates,
    campaignStatus:data.campaigns.length
      ? 'metadata_only_no_performance_or_buyer_verification'
      : 'not_evaluable_without_authorized_campaign_records',
    gtmDirection:top ? {
      status:'research_hypothesis_only',
      buyerSegment:top.industry,
      rationale:'Public announcement and manually assessed adjacency justify checking technical fit; they do not establish buying intent.',
      nextAction:'Validate the end-product application, material, sourcing model, volumes, drawings authorization and decision-maker before prospecting.'
    } : {
      status:'insufficient_evidence',
      buyerSegment:null,
      rationale:'No fresh, sufficiently aligned public candidate.',
      nextAction:'Collect more independent evidence and challenge the initial client-fit hypotheses.'
    }
  };
}
