/** Shared SQL projection selector: authorize from original operational tables ONLY.
 * Canonical people view is parity-verified as a reporting projection.
 * Client owner and SDR manager exceptions are NOT silently repaired here.
 */
const ORIG=Object.freeze({people:'org_people',accounts:'account_team_mapping',sdr:'sdr_reporting_mapping'});
const CANON_PEOPLE='v_canonical_org_people_current';
export function organizationReadSource(env={}, {entity='people',purpose='display'}={}){
 if(!Object.hasOwn(ORIG,entity)||!['display','authorization'].includes(purpose))
  throw Error('Invalid organization data-access intent');
 if(purpose==='authorization'||entity!=='people')return ORIG[entity];
 const on=String(env?.CHUCK_CANONICAL_OPS_READS_ENABLED??'').toLowerCase()==='true';
 return on?CANON_PEOPLE:ORIG.people;
}
