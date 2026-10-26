import {keys,validDate,equal} from './common.mjs';

/** Typed values only. No locale parsing, unit conversions or inferred periods. */
export function validateQuantity(q){
 const errors=[];
 if(!keys(q,['numericValue','unit','qualifier','rangeLow','rangeHigh','sourceDate','geography','application','componentRef','period']))return {ok:false,errors:['quantity: invalid fields']};
 if(!['exact','approximately','range','unknown'].includes(q.qualifier))errors.push('quantity: qualifier');
 for(const k of ['numericValue','rangeLow','rangeHigh'])if(q[k]!==null&&(typeof q[k]!=='number'||!Number.isFinite(q[k])))errors.push('quantity: typed finite number required');
 for(const k of ['unit','geography','application','componentRef','period'])if(typeof q[k]!=='string'||q[k].length>220)errors.push('quantity: text context');
 if(!q.unit||!q.period)errors.push('quantity: unit and period required');
 if(q.sourceDate!==null&&!validDate(q.sourceDate))errors.push('quantity: invalid date');
 if(q.qualifier==='range'){
  if(q.numericValue!==null||q.rangeLow===null||q.rangeHigh===null||q.rangeLow>q.rangeHigh)errors.push('quantity: invalid range');
 }else if(q.rangeLow!==null||q.rangeHigh!==null)errors.push('quantity: non-range bounds');
 if(['exact','approximately'].includes(q.qualifier)&&q.numericValue===null)errors.push('quantity: missing numeric value');
 if(q.qualifier==='unknown'&&q.numericValue!==null)errors.push('quantity: unknown value must be null');
 return {ok:errors.length===0,errors};
}
export function compareQuantities(a,b){
 if(!validateQuantity(a).ok||!validateQuantity(b).ok||a.qualifier!=='exact'||b.qualifier!=='exact')return 'unavailable';
 if(!['unit','period','geography','application','componentRef'].every(k=>a[k]===b[k]))return 'unavailable';
 return equal(a.numericValue,b.numericValue)?'equal':'different';
}
