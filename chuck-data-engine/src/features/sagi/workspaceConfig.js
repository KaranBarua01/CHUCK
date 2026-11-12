/**
 * SAGI workspace allowlist derived from AccountsConfig (33 enabled accounts).
 * Secret values are NEVER stored in this manifest or in the repository.
 */
import manifest from './workspaces.json' with {type:'json'};

export const SAGI_WORKSPACES=Object.freeze(manifest.map(x=>Object.freeze({...x})));
const labels=Object.freeze(SAGI_WORKSPACES.map(x=>x.label));
const fail=code=>{throw new Error(code)};

/**
 * The Cloudflare secret SAGI_WORKSPACE_KEYS_JSON is a JSON map:
 * { "SAGI_Bremer": "<key>", ... }.
 * Do not log this Map or return it from a Worker endpoint.
 */
export function loadSagiWorkspaceKeys(secretJson){
 if(typeof secretJson!=='string'||!secretJson.trim())fail('SAGI_SECRET_MISSING');
 let obj;
 try{obj=JSON.parse(secretJson)}catch{fail('SAGI_SECRET_INVALID_JSON')}
 if(!obj||Array.isArray(obj)||typeof obj!=='object')fail('SAGI_SECRET_INVALID_FORMAT');
 const allowed=new Set(labels);
 for(const name of Object.keys(obj))if(!allowed.has(name))fail('SAGI_SECRET_UNKNOWN_WORKSPACE');
 if(labels.some(x=>!Object.hasOwn(obj,x)))fail('SAGI_SECRET_INCOMPLETE');
 const keys=new Map(),seen=new Set();
 for(const label of labels){
  const value=obj[label];
  if(typeof value!=='string'||value.length<16||value.length>256||/[\x00-\x1f\x7f]/.test(value))
    fail('SAGI_SECRET_INVALID_KEY');
  if(seen.has(value))fail('SAGI_SECRET_DUPLICATE_KEY');
  keys.set(label,value);seen.add(value);
 }
 return keys;
}

/** Safe structural check, returning no keys and no key fingerprints. */
export function credentialCoverage(secretJson){
 const keys=loadSagiWorkspaceKeys(secretJson);
 return {total:labels.length,present:keys.size,missing:0,unexpected:0,duplicateValues:0};
}
