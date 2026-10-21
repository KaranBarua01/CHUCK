/**
 * CI-402: conservative review candidates. A discrepancy is NOT adjudicated as
 * false, fraud, replacement, changed demand or verified contradiction.
 */
import {graphId,sortById} from './linker.mjs';
const METRICS=new Set([
 'annual_quantity','typical_order_quantity','machines_affected','cables_per_machine',
 'cable_length_range','panel_power','diameter_range','minimum_order_quantity'
]);
function exact(c){
 return c.assertion_kind==='source_reported'&&c.modality==='explicit'&&
  c.lifecycle==='current'&&c.review_status!=='rejected'&&
  !('qualifier' in c.value)&&
  (!c.temporal||!c.temporal.valid_from&&!c.temporal.valid_to);
}
function distinct(a,b){
 if(a.kind==='number'&&b.kind==='number'){
  return a.unit===b.unit?a.value!==b.value:null;
 }
 if(a.kind==='range'&&b.kind==='range'){
  return a.unit===b.unit?
   a.value.max<b.value.min||b.value.max<a.value.min:null;
 }
 if(a.kind==='number'&&b.kind==='range'){
  return a.unit===b.unit?a.value<b.value.min||a.value>b.value.max:null;
 }
 if(a.kind==='range'&&b.kind==='number')return distinct(b,a);
 return null;
}
const sourceId=c=>c.support[0]?.record_id||'';
const asOf=c=>c.temporal?.as_of||null;
function eligible(c){return exact(c)&&c.subject_id.startsWith('cid_')&&
 c.case_ids.length>0&&c.support.length===1;}
export async function detectPotentialConflicts(claims,caseProfiles,clientId){
 const bucket=new Map();
 for(const c of claims){
  if(!eligible(c))continue;
  for(const caseId of c.case_ids){
   const info=caseProfiles.get(caseId);
   if(!info||!info.buyer?.startsWith('cid_')||!info.supplier?.startsWith('cid_')||
    info.products.length!==1||!info.products[0].startsWith('cid_')||
    (c.subject_id!==info.buyer&&c.subject_id!==info.supplier))continue;
   const key=[c.subject_id,info.buyer,info.supplier,info.products[0],c.predicate].join('|');
   if(!bucket.has(key))bucket.set(key,[]);
   bucket.get(key).push({claim:c,product:info.products[0]});
  }
 }
 const reviews=new Map();
 for(const list of bucket.values()){
  list.sort((a,b)=>a.claim.id.localeCompare(b.claim.id));
  for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
   const a=list[i].claim,b=list[j].claim;
   if(a.id===b.id||sourceId(a)===sourceId(b))continue;
   // A different explicit as-of date can indicate a legitimate change.
   if(asOf(a)!==asOf(b)&&(asOf(a)!==null||asOf(b)!==null))continue;
   const numeric=METRICS.has(a.predicate)?distinct(a.value,b.value):null;
   const opposing=a.polarity!=='neutral'&&b.polarity!=='neutral'&&
    a.polarity!==b.polarity&&
    JSON.stringify(a.value)===JSON.stringify(b.value);
   const reason=numeric===true?'different_explicit_values':
    opposing?'opposing_explicit_polarity':null;
   if(!reason)continue;
   const id=await graphId('review',[clientId,reason,a.id,b.id]);
   reviews.set(id,{id,kind:'possible_conflict',reason,subject_id:a.subject_id,
    product_id:list[i].product,predicate:a.predicate,left_claim_id:a.id,
    right_claim_id:b.id,status:'pending'});
  }
 }
 return sortById([...reviews.values()]);
}
