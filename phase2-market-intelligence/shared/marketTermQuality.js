// Deterministic, conservative vocabulary filtering; never evidence verification.
// Prioritize repeated concepts or clearly technical expressions over arbitrary
// headline n-grams; source text is untrusted and stays unverified.
const NON_TERMS=new Set((
 'influence influences influenced influencing lead leads leading '+
 'hypothetical hypotheticaly claims claimed claims suggest suggests '+
 'shows showing show say says said reported reporting report update '+
 'updates planning plans plan boosts boost boosted causing caused '+
 'affects affected affect driving driven drives drive contains include '+
 'includes included reveals revealed possible potentially emerging '+
 'future current wider narrow more less recent ongoing revised '+
 'according indicates indicated announced announces with without '+
 'on amid off into across while however is was were has have '+
 'due another research outlook fictional sample example'
).split(' '));
const GENERIC=new Set(('component components supply supplies supplier suppliers '+
 'manufacturing industry industries report reports overview review '+
 'vehicles equipment outlook factory market markets sector sectors '+
 'company companies data trend trends statistics article bulletin '+
 'plant plants').split(' '));
function safeParts(term){
 const parts=term.split(' ');
 if(parts.length>4||parts.some(w=>NON_TERMS.has(w)))return null;
 if(parts.length===1&&GENERIC.has(parts[0]))return null;
 return parts;
}
export function prioritizeTermCandidates(candidates,{limit=8}={}){
 if(!Array.isArray(candidates)||!Number.isInteger(limit)||limit<0||limit>12)
  throw new TypeError('Invalid term candidate budget');
 const candidatesByTerm=new Map(candidates.map(c=>[c.term,c]));
 const qualified=candidates.filter(c=>{
  if(!c||typeof c.term!=='string'||!(c.sources instanceof Map)||
   !Number.isFinite(c.score))throw new TypeError('Invalid candidate record');
  const parts=safeParts(c.term);
  if(!parts)return false;
  const independent=new Set([...c.sources.keys()].map(k=>k.split('\n')[0])).size;
  const technical=parts.some(w=>w.includes('-'))||
   (parts.length>=2&&c.score>=13);
  if(independent<2&&!technical)return false;
  // Prefer the complete two-/three-word technical expression to a
  // one-word fragment when both occur in the same source material.
  if(parts.length===1&&technical){
   if([...candidatesByTerm.values()].some(other=>
      other.term.startsWith(c.term+' ')&&safeParts(other.term)!==null&&
      other.sources.size>=c.sources.size))return false;
  }
  // Single publication and a generic three-word combination is not a term.
  if(independent<2&&parts.every(w=>GENERIC.has(w)))return false;
  return true;
 });
 qualified.sort((a,b)=>b.sources.size-a.sources.size||
  b.score-a.score||b.term.length-a.term.length||a.term.localeCompare(b.term));
 const output=[];
 if(limit===0)return Object.freeze(output);
 for(const c of qualified){
  // When a longer high-confidence expression is present, avoid
  // adding the overlapping shorter duplicate in the same batch.
  if(output.some(x=>x.term.startsWith(c.term+' ')&&
     x.sources.size>=c.sources.size))continue;
  output.push(c);
  if(output.length===limit)break;
 }
 return Object.freeze(output);
}
