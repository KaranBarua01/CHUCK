// CHUCK: NAICS industry classifications are candidate filters, not growth evidence.
export const NAICS_HYPOTHESES_VERSION='chmi-naics-industrial-hypotheses-2022-v1';
const FIELDS=['version','publisherReference','taxonomyVintage','sourceOfSectorHypotheses',
 'actualIndustryClassificationVerified','naicsCrosswalkVerified','scope','sectors'];
const SECTOR=['id','label','hypothesis','codes','caveat'];
const ENTRY=['code','title','relationship'];
function shape(x,keys){
 if(!x||typeof x!=='object'||Array.isArray(x)||
   Object.keys(x).length!==keys.length||
   Object.keys(x).some(k=>!keys.includes(k)))
  throw new TypeError('NAICS classification shape mismatch');
}
const text=s=>typeof s==='string'&&s.length>=4&&s.length<=250&&
 !/[\u0000-\u001f\u007f<>\x60]/.test(s);
export function validateNaicsHypotheses(x){
 shape(x,FIELDS);
 if(x.version!==NAICS_HYPOTHESES_VERSION||
 x.publisherReference!=='https://www.census.gov/naics/'||
 x.taxonomyVintage!=='2022'||
 x.sourceOfSectorHypotheses!=='operator_provided_candidates'||
 x.actualIndustryClassificationVerified!==false||
 x.naicsCrosswalkVerified!==false||!text(x.scope)||
 !Array.isArray(x.sectors)||x.sectors.length!==5)
  throw new TypeError('Only unapproved 2022 industrial NAICS hypotheses are supported');
 const ids=new Set(),allCodes=new Set();
 for(const s of x.sectors){
  shape(s,SECTOR);
  if(!/^[a-z][a-z0-9_]{5,48}$/.test(s.id)||ids.has(s.id)||
   !text(s.label)||!text(s.hypothesis)||!text(s.caveat)||
   !Array.isArray(s.codes)||s.codes.length<1||s.codes.length>4)
   throw new TypeError('Invalid NAICS sector');
  ids.add(s.id);
  for(const row of s.codes){
   shape(row,ENTRY);
   if(typeof row.code!=='string'||!/^\d{6}$/.test(row.code)||
    allCodes.has(row.code)||!text(row.title)||
    !['direct','adjacent','broad'].includes(row.relationship))
    throw new TypeError('Invalid/duplicate NAICS mapping');
   allCodes.add(row.code);
  }
 }
 return Object.freeze({sectorCount:ids.size,uniqueCodeCount:allCodes.size});
}
export function previewNaicsHypotheses(catalog,{referenceVintage='2022'}={}){
 const totals=validateNaicsHypotheses(catalog);
 if(!['2017','2022'].includes(referenceVintage))
  throw new TypeError('NAICS vintage must be stated: 2017 or 2022');
 const compatible=referenceVintage===catalog.taxonomyVintage;
 return Object.freeze({
  mode:'chmi-naics-hypotheses-preview-v1',targetNaicsVintage:'2022',
  intendedDatasetVintage:referenceVintage,
  exactNaicsVintageMatch:compatible,
  automaticCrosswalkAllowed:false,
  status:compatible?'HYPOTHESES_ONLY_NOT_EVIDENCE':'NAICS_CROSSWALK_REQUIRED',
  sectorCount:totals.sectorCount,uniqueCodeCount:totals.uniqueCodeCount,
  sectors:Object.freeze(catalog.sectors.map(s=>Object.freeze({
   id:s.id,label:s.label,hypothesis:s.hypothesis,caveat:s.caveat,
   codes:Object.freeze(s.codes.map(x=>Object.freeze({...x}))),
  }))),
  classifiesCompanies:false,establishesMarketGrowth:false,
  sourceCollectionEnabled:false,modelCalls:0,networkRequests:0,
 });
}
export function renderNaicsHypotheses(p){
 if(p?.mode!=='chmi-naics-hypotheses-preview-v1'||
  p.sourceCollectionEnabled!==false||p.modelCalls!==0||
  p.networkRequests!==0||p.automaticCrosswalkAllowed!==false||
  p.classifiesCompanies!==false||p.establishesMarketGrowth!==false)
  throw new TypeError('Invalid or active NAICS preview');
 const out=['# CHUCK | Proposed NAICS Sector Filters — NOT VERIFIED GROWTH','',
  '**Catalog vintage:** 2022; **Intended dataset vintage:** '+p.intendedDatasetVintage,
  '**Status:** '+p.status,
  '**Crosswalk approved:** NEVER by this preview','',
 ];
 for(const s of p.sectors){
  out.push('## '+s.label,'',s.hypothesis,'',
   ...s.codes.map(x=>'- '+x.code+' ('+x.relationship+'): '+x.title),
   '',s.caveat,'');
 }
 out.push('','**Interpretation:** Census CBP 2023 data use 2017 NAICS; do not automatically join these 2022-code hypotheses without a verified code-specific 2017/2022 crosswalk. Identical code digits alone do not prove unchanged definition.','',
  '**Safety:** No company harvesting, market claims, network calls or source approval.','');
 return out.join('\n');
}
