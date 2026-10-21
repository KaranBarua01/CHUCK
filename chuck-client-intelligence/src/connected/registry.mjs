/**
 * CI-401: trusted, explicitly reviewed canonical identity rules.
 * No fuzzy merges, unreviewed aliases, arbitrary expressions, AI or IO.
 */
export const DEFAULT_IDENTITY_REGISTRY=Object.freeze({
 version:'1.0.0',
 entries:[
  {kind:'organization',key:'bremer',name:'Bremer',aliases:['Bremer Manufacturing','Brimer']},
  {kind:'component',key:'solar_mounting_brackets',name:'solar mounting brackets',aliases:['solar panel mounting brackets','aluminum brackets']},
  {kind:'component',key:'round_steel_pipes',name:'round steel mounting pipes',aliases:['round steel mounting pipes']},
  {kind:'component',key:'industrial_cables',name:'industrial cable assemblies',aliases:['industrial cable assemblies']},
  {kind:'component',key:'cylindrical_grinding',name:'cylindrical grinding',aliases:['cylindrical grinding']},
  {kind:'component',key:'aluminum_castings',name:'aluminum castings',aliases:['aluminum castings']},
  {kind:'component',key:'metal_castings',name:'metal castings',aliases:['metal castings']},
  {kind:'material',key:'aluminum',name:'aluminum',aliases:['aluminium']},
  {kind:'material',key:'steel',name:'steel',aliases:[]},
  {kind:'material',key:'cast_iron',name:'cast iron',aliases:[]},
  {kind:'manufacturing_process',key:'cnc_machining',name:'CNC machining',aliases:[]},
  {kind:'manufacturing_process',key:'grinding',name:'grinding',aliases:[]},
  {kind:'manufacturing_process',key:'laser_punching',name:'laser punching',aliases:[]},
  {kind:'manufacturing_process',key:'brake_press',name:'brake press',aliases:[]},
  {kind:'manufacturing_process',key:'sheet_metal_fabrication',name:'sheet metal fabrication',aliases:[]},
  {kind:'manufacturing_process',key:'sand_casting',name:'sand casting',aliases:[]}
 ]
});
const K=/^[a-z][a-z0-9_]{1,63}$/;
const O=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const clean=s=>String(s).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
export const normalizeIdentityName=clean;
export function validateIdentityRegistry(registry){
 if(!O(registry)||! /^\d+\.\d+\.\d+$/.test(registry.version||'')||
  !Array.isArray(registry.entries)||registry.entries.length>2000)throw Error('IDENTITY_INVALID_REGISTRY');
 const keys=new Set(),aliases=new Map();
 for(const entry of registry.entries){
  if(!O(entry)||!K.test(entry.kind||'')||!K.test(entry.key||'')||
   typeof entry.name!=='string'||!entry.name.trim()||entry.name.length>300||
   !Array.isArray(entry.aliases)||entry.aliases.length>100||
   entry.aliases.some(a=>typeof a!=='string'||!a.trim()||a.length>300))
   throw Error('IDENTITY_INVALID_ENTRY');
  const key=entry.kind+':'+entry.key;
  if(keys.has(key))throw Error('IDENTITY_DUPLICATE_KEY');
  keys.add(key);
  for(const alias of [entry.name,...entry.aliases]){
   const name=clean(alias);
   const k=entry.kind+':'+name;
   if(aliases.has(k)&&aliases.get(k)!==key)throw Error('IDENTITY_AMBIGUOUS_REVIEWED_ALIAS');
   aliases.set(k,key);
  }
 }
 return registry;
}
export function lookupReviewedIdentity(registry,kind,name){
 const needle=clean(name);
 const found=registry.entries.filter(e=>e.kind===kind&&[e.name,...e.aliases].some(n=>clean(n)===needle));
 return found.length===1?found[0]:null;
}
