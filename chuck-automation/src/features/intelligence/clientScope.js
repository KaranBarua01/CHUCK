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
// Resolve the client from the FIRST company in a Circleback meeting title.
// Titles normally look like "Client <> Counterparty - Type". Older one-company
// headings ("Client - Account Review") remain supported, but arbitrary
// appearances of an approved alias elsewhere in the title are never accepted.
export function meetingClientHeader(title) {
  const raw=String(title||'').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&amp;/gi,'&').replace(/\*/g,'').trim();
  if (!raw || raw.length>300) return null;
  const separator=raw.indexOf('<>');
  let header;
  if (separator>=0) {
    if (raw.indexOf('<>',separator+2)>=0 || !raw.slice(separator+2).trim())
      return null;
    header=raw.slice(0,separator).trim();
  } else {
    // A single-company title may have a meeting-type suffix after " - ".
    // No substring scan: "Corey Associates meets Bremer" is not an
    // approved Bremer (or Corey) header.
    header=raw.split(/\s+[-–—]\s+/,2)[0].trim();
  }
  return header || null;
}
function canonicalClientName(text) {
  return String(text||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
export function matchIntelClient(title,env={}) {
  const header=meetingClientHeader(title);
  const normalized=canonicalClientName(header);
  if(!normalized)return null;
  const matches=[];
  for(const [clientId,aliases] of Object.entries(approvedIntelClients(env))) {
    if(aliases.some(alias=>canonicalClientName(alias)===normalized))
      matches.push(clientId);
  }
  // Ambiguous aliases must be reviewed, never attributed arbitrarily.
  return matches.length===1?matches[0]:null;
}
