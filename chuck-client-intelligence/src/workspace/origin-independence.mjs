import {unique,key} from './common.mjs';
/** Unknown lineage never adds an independent origin; opposing claims survive. */
export function independentOrigins(claims){
 const groups=new Map(),unknown=[];
 for(const c of claims){if(!c.originGroupId){unknown.push(c.source);continue;}const list=groups.get(c.originGroupId)||[];list.push(c);groups.set(c.originGroupId,list);}
 return {independentCount:groups.size,unknownCount:unique(unknown).length,groups:[...groups].sort(([a],[b])=>a<b?-1:1).map(([originGroupId,cs])=>({originGroupId,sourceRefs:unique(cs.map(c=>c.source)),claimIds:unique(cs.map(c=>c.claimId)),hasSupport:cs.some(c=>c.stance==='supports'&&c.polarity!=='negative'),hasContradiction:cs.some(c=>c.stance==='contradicts'||c.stance==='supports'&&c.polarity==='negative')}))};
}
