// Storage substitute only: production contracts and source validation stay real.
export class R2Mock {
 constructor(){this.objects=new Map();this.seq=0;this.fail=null;this.beforePut=null;}
 async get(key){const item=this.objects.get(key);return item?{etag:item.etag,
  json:async()=>structuredClone(item.value),text:async()=>item.body}:null;}
 async head(key){const item=this.objects.get(key);return item?{etag:item.etag}:null;}
 async put(key,body,options={}){
  if(this.fail?.(key))throw Error('INJECTED_R2_FAILURE');
  await this.beforePut?.(key,body,options);
  const item=this.objects.get(key),condition=options.onlyIf||{};
  if(condition.etagDoesNotMatch==='*'&&item)return null;
  if(condition.etagMatches!==undefined&&item?.etag!==condition.etagMatches)return null;
  const encoded=String(body),etag='etag-'+(++this.seq);
  this.objects.set(key,{etag,body:encoded,value:JSON.parse(encoded)});return {etag};
 }
 async list({prefix,limit=1000,cursor}){
  const keys=[...this.objects.keys()].filter(k=>k.startsWith(prefix)).sort();
  const start=cursor?Number(cursor):0;
  return {objects:keys.slice(start,start+limit).map(key=>({key})),
   truncated:start+limit<keys.length,cursor:start+limit<keys.length?String(start+limit):undefined};
 }
 async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])this.objects.delete(key);}
}
