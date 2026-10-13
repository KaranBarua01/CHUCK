// CHUCK Build 09A: static, operator-selectable Bing RSS query lenses.
// Query candidates only. Never call providers, fetch articles or infer signals.
import {validateResearchRequest} from './contracts.js';

const TERMS=Object.freeze({
 demand:Object.freeze(['sales growth','new orders']),
 capacity:Object.freeze(['capacity expansion','new facilities']),
 supply:Object.freeze(['supply chain','supplier shortage']),
 cost:Object.freeze(['input costs','price increases']),
 policy:Object.freeze(['regulation','tariffs']),
 technology:Object.freeze(['automation','technology investment']),
 risk:Object.freeze(['layoffs','disruption']),
 confidence_context:Object.freeze(['official statistics','survey methodology']),
 counter_evidence:Object.freeze(['declining demand','business closures']),
});
export const BING_LENS_IDS=Object.freeze(Object.keys(TERMS));

function quote(term){
 if(typeof term!=='string'||term.length<2||term.length>120||
  /["\u0000-\u001f\u007f<>]/.test(term))
  throw new TypeError('Unsafe query phrase');
 return '"'+term+'"';
}
function locationExpression(region){
 if(['USA','US','United States'].includes(region))
  return '("USA" OR "United States" OR "U.S.")';
 return quote(region);
}
export function compileBingLensQuery(research,searchLens){
 const request=validateResearchRequest(research);
 if(typeof searchLens!=='string'||!Object.hasOwn(TERMS,searchLens)||
  (searchLens!=='counter_evidence'&&!request.signalTypes.includes(searchLens)))
  throw new TypeError('Search lens must be a requested signal or counter_evidence');
 const tokens=TERMS[searchLens];
 const query=quote(request.market)+' '+locationExpression(request.region)+
  ' ('+tokens.map(quote).join(' OR ')+')';
 if(query.length>300)throw new TypeError('Focused Bing RSS query exceeds safe length');
 return Object.freeze({
  searchLens,query,keywords:tokens,
  claimClassification:false,geographyVerified:false,
  publicationDateVerified:false,providerSyntaxVerified:false,
 });
}
export function listBingLensQueries(research){
 const checked=validateResearchRequest(research);
 const choices=[...checked.signalTypes,'counter_evidence'];
 return Object.freeze(choices.map(searchLens=>
  compileBingLensQuery(checked,searchLens)));
}
