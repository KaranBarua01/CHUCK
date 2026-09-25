export function detectOutreachMapping(headers=[],type='email'){
  const normalized=headers.map(normalize);
  const mapping={};
  mapping.contactName=find(normalized,['contact name','name','full name']);
  mapping.firstName=find(normalized,['first name','firstname','contact first name']);
  mapping.lastName=find(normalized,['last name','lastname','contact last name']);
  mapping.email=find(normalized,['email address','email id','email','prospect email']);
  mapping.phone=find(normalized,['contact phone','contact phone 1','phone','phone number']);
  mapping.extension=find(normalized,['extension','ext']);
  mapping.status=type==='call'
    ? find(normalized,['call disposition','call outcome','disposition','outcome'])
    : find(normalized,['email delivery','email status','delivery status','email outcome']);
  const unresolved=[];
  if(mapping.email<0) unresolved.push('Email Address');
  if(mapping.status<0) unresolved.push(type==='call'?'Call Outcome':'Email Delivery');
  return{mapping,confidence:unresolved.length?'incomplete':'exact',unresolved,headers:[...headers],type};
}
export function renderOutreachMapping(headers=[],mapping={}){const pairs=[['Contact Name','contactName'],['First Name','firstName'],['Last Name','lastName'],['Email Address','email'],['Contact Phone','phone'],['Extension','extension'],['Status / Outcome','status']];return pairs.filter(([,k])=>Number(mapping[k])>=0).map(([label,k])=>`${headers[mapping[k]]} -> ${label}`).join('\n');}
export function applyMappingCorrection(headers=[],current={},text=''){const next={...current};for(const part of String(text||'').split(/[;\n]+/)){const m=part.match(/^\s*(.+?)\s*=\s*(.+?)\s*$/);if(!m)continue;const canonical=normalize(m[1]),source=normalize(m[2]);const idx=headers.findIndex(h=>normalize(h)===source);if(idx<0)continue;const key=canonicalKey(canonical);if(key)next[key]=idx;}return next;}
function canonicalKey(v){if(['email','email address','email id'].includes(v))return'email';if(['email delivery','delivery status','email status'].includes(v))return'status';if(['call outcome','call disposition','outcome','disposition'].includes(v))return'status';if(['contact name','name'].includes(v))return'contactName';if(v==='first name')return'firstName';if(v==='last name')return'lastName';if(['contact phone','phone'].includes(v))return'phone';if(['extension','ext'].includes(v))return'extension';return'';}
function find(h,a){const wanted=new Set(a.map(normalize));return h.findIndex(x=>wanted.has(x));}
function normalize(v){return String(v??'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');}
