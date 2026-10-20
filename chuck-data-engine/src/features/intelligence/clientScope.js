// Explicit market-intelligence scope. Never assume every operational QFR account is approved.
// JSON object: {"bremer":["Bremer","Brimer"],"other-client":["Other Client"]}
const DEFAULT_CLIENTS=Object.freeze({bremer:['Bremer','Brimer']});
export function approvedIntelClients(env={}) {
  const raw=String(env.CHUCK_INTEL_CLIENTS_JSON||'').trim();
  if(!raw)return DEFAULT_CLIENTS;
  let input;
  try {input=JSON.parse(raw);} catch {throw new Error('INVALID_INTEL_CLIENT_ALLOWLIST');}
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('INVALID_INTEL_CLIENT_ALLOWLIST');
  const list={};
  for(const [id,names] of Object.entries(input)){
    if(!/^[a-z][a-z0-9_-]{1,49}$/.test(id)||!Array.isArray(names)||!names.length||names.length>20)throw new Error('INVALID_INTEL_CLIENT_ALLOWLIST');
    list[id]=names.map(n=>String(n).trim()).filter(n=>n.length>=4&&n.length<=100);
    if(list[id].length!==names.length)throw new Error('INVALID_INTEL_CLIENT_ALLOWLIST');
  }
  return list;
}
export function matchIntelClient(title,env={}) {
  const normalized=String(title||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  if(!normalized)return null;
  const matches=[];
  for(const [clientId,aliases] of Object.entries(approvedIntelClients(env))){
    if(aliases.some(alias=>{
      const name=alias.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      return (' '+normalized+' ').includes(' '+name+' ');
    }))matches.push(clientId);
  }
  // Ambiguous multi-client titles must be reviewed, not attributed arbitrarily.
  return matches.length===1?matches[0]:null;
}
