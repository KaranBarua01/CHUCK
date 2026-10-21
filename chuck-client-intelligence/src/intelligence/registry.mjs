/**
 * CI-202: extendable, literal-phrase registry. No dynamically executable code,
 * user-defined regular expressions, AI services or database dependencies.
 */
export const DEFAULT_REGISTRY = Object.freeze({
  version: '1.0.0',
  products: [
    {key:'solar_mounting_brackets',name:'solar mounting brackets',
      aliases:['solar panel mounting brackets','mounting brackets','aluminum brackets','slotted brackets','brackets','bracket']},
    {key:'round_steel_pipes',name:'round steel mounting pipes',
      aliases:['round steel mounting pipes','round steel pipes','steel mounting pipes','round tubing','steel tubing','round steel tubing','pipes','pipe']},
    {key:'industrial_cables',name:'industrial cable assemblies',
      aliases:['cable assemblies','high-flex cable','high flex cable','machine cables','cables','cable']},
    {key:'cylindrical_grinding',name:'cylindrical grinding',
      aliases:['cylindrical id/od grinding','cylindrical grinding','id/od grinding','precision grinding']},
    {key:'aluminum_castings',name:'aluminum castings',aliases:['aluminum sand castings','aluminum castings','aluminium castings']},
    {key:'metal_castings',name:'metal castings',aliases:['cast iron castings','steel castings','castings','casting']}
  ],
  processes: [
    {key:'cnc_machining',name:'CNC machining',aliases:['computer numerical control machining','cnc machining','cnc milling','cnc']},
    {key:'grinding',name:'grinding',aliases:['id/od grinding','cylindrical grinding','grinding']},
    {key:'laser_punching',name:'laser punching',aliases:['laser punching','laser cutting']},
    {key:'brake_press',name:'brake press',aliases:['brake-press','brake press']},
    {key:'sheet_metal_fabrication',name:'sheet metal fabrication',aliases:['sheet-metal fabrication','sheet metal fabrication']},
    {key:'sand_casting',name:'sand casting',aliases:['sand casting','sand-cast','sand cast']}
  ],
  materials: [
    {key:'aluminum',name:'aluminum',aliases:['aluminium','aluminum']},
    {key:'steel',name:'steel',aliases:['steel']},
    {key:'cast_iron',name:'cast iron',aliases:['cast iron']}
  ]
});
const WORD=/[\p{L}\p{N}_]/u;
const REGKEY=/^[a-z][a-z0-9_]{1,63}$/;
const safe= s => typeof s==='string' && s.length>0 && s.length<=200;
function validateItems(items,label) {
  if(!Array.isArray(items)||items.length>500)throw new Error('INVALID_REGISTRY_'+label);
  const keys=new Set();
  for(const item of items){
    if(!item||!REGKEY.test(item.key||'')||!safe(item.name)||!Array.isArray(item.aliases)||
       item.aliases.length>40||item.aliases.some(x=>!safe(x)))throw new Error('INVALID_REGISTRY_'+label);
    if(keys.has(item.key))throw new Error('DUPLICATE_REGISTRY_KEY_'+item.key);
    keys.add(item.key);
  }
}
export function validateRegistry(registry){
  if(!registry||!/^\d+\.\d+\.\d+$/.test(registry.version||''))throw new Error('INVALID_REGISTRY_VERSION');
  for(const name of ['products','processes','materials'])validateItems(registry[name],name);
  return registry;
}
// Only literal word-bounded phrase matching. Rejects e.g. "casting" inside
// "forecasting", and "pipe" inside "pipeline". No external regex input.
function phraseAt(text,alias){
  const lower=text.toLocaleLowerCase('en-US'), needle=alias.toLocaleLowerCase('en-US');
  let from=0,pos;
  while((pos=lower.indexOf(needle,from))>=0){
    const after=pos+needle.length;
    if((pos===0||!WORD.test(lower[pos-1])) &&
       (after===lower.length||!WORD.test(lower[after])))return true;
    from=pos+1;
  }
  return false;
}
export function matchedItems(text,items) {
  const matches=[];
  for(const item of items) {
    const candidates=[item.name,...item.aliases].sort((a,b)=>b.length-a.length);
    const found=candidates.find(alias=>phraseAt(text,alias));
    if(found)matches.push({item,matched:found});
  }
  return matches.sort((a,b)=>b.matched.length-a.matched.length);
}
export function uniqueProductMatches(text,registry=DEFAULT_REGISTRY) {
  const matches=matchedItems(text,registry.products);
  // Avoid the broad "castings" entity appearing alongside the specific
  // "aluminum castings" entity if a phrase has already matched the same text.
  const specific=matches.find(x=>x.item.key==='aluminum_castings');
  return specific?matches.filter(x=>x.item.key!=='metal_castings'):matches;
}
export function normalizeOrg(text){
  return String(text||'').replace(/\*/g,'').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
}
