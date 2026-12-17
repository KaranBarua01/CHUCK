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

/**
 * Names match Upload-SAGI-Secrets.ps1 which bulk-uploaded 33 independent
 * Cloudflare secret bindings rather than SAGI_WORKSPACE_KEYS_JSON.
 */
export function workspaceSecretName(label){
 if(!labels.includes(label))fail('SAGI_SECRET_UNKNOWN_WORKSPACE');
 const suffix=label.replace(/^sagi[\s_-]*/i,'')
   .replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').toUpperCase();
 if(!suffix)fail('SAGI_SECRET_INVALID_NAME');
 return 'SAGI_'+suffix+'_API_KEY';
}

/**
 * Prefer the 33 individual Worker bindings when any is configured.
 * Never silently merge partial individual credentials with a stale JSON bundle.
 * The older combined secret remains supported for backwards compatibility.
 */
export function loadSagiWorkspaceKeysFromEnv(env){
 if(!env||typeof env!=='object')fail('SAGI_SECRET_MISSING');
 const names=SAGI_WORKSPACES.map(x=>workspaceSecretName(x.label));
 const present=names.filter(name=>typeof env[name]==='string'&&env[name].length>0);
 if(present.length){
  if(present.length!==names.length)fail('SAGI_SECRET_INCOMPLETE');
  const values=Object.fromEntries(SAGI_WORKSPACES.map((x,i)=>[x.label,env[names[i]]]));
  return loadSagiWorkspaceKeys(JSON.stringify(values));
 }
 return loadSagiWorkspaceKeys(env.SAGI_WORKSPACE_KEYS_JSON);
}

/**
 * Fail-safe loader for scheduled jobs. A configured workspace whose secret is
 * missing or malformed is skipped on its own; every other workspace keeps its
 * key. Two labels sharing one key value are both skipped (likely mis-pasted).
 * Returns labels only for the skipped workspaces, never values or fingerprints.
 */
export function loadAvailableSagiWorkspaceKeys(env){
 if(!env||typeof env!=='object')fail('SAGI_SECRET_MISSING');
 const names=SAGI_WORKSPACES.map(x=>workspaceSecretName(x.label));
 const anyIndividual=names.some(name=>typeof env[name]==='string'&&env[name].length>0);
 if(!anyIndividual)return {keys:loadSagiWorkspaceKeys(env.SAGI_WORKSPACE_KEYS_JSON),missing:[],invalid:[],duplicate:[]};
 const candidates=new Map(),missing=[],invalid=[];
 SAGI_WORKSPACES.forEach((workspace,i)=>{
  const value=env[names[i]];
  if(typeof value!=='string'||!value.length){missing.push(workspace.label);return;}
  if(value.length<16||value.length>256||/[\x00-\x1f\x7f]/.test(value)){invalid.push(workspace.label);return;}
  candidates.set(workspace.label,value);
 });
 const counts=new Map();
 for(const value of candidates.values())counts.set(value,(counts.get(value)||0)+1);
 const keys=new Map(),duplicate=[];
 for(const [label,value] of candidates){
  if(counts.get(value)>1)duplicate.push(label);else keys.set(label,value);
 }
 return {keys,missing,invalid,duplicate};
}

export function credentialCoverageFromEnv(env){
 const keys=loadSagiWorkspaceKeysFromEnv(env);
 return {total:labels.length,present:keys.size,missing:0,unexpected:0,duplicateValues:0};
}
