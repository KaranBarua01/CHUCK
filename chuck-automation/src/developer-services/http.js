const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export const respond=(status,body,headers={})=>Response.json(body,{status,headers:{...HEADERS,...headers}});
export const channelId=/^[CG][A-Z0-9]{8,20}$/;
export const userId=/^[UW][A-Z0-9]{8,20}$/;
export const timestamp=/^[0-9]{10,12}\.[0-9]{6}$/;
export const cursorPattern=/^[A-Za-z0-9_+\-/=]{1,1024}$/;
export const failure=(status,error)=>Object.assign(new Error(error),{status,safeError:error});
export const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
export const prefix=p=>'[CHUCK DEV: '+p+'] ';
export const validObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export const allowedKeys=(o,keys)=>validObject(o)&&Object.keys(o).every(k=>keys.includes(k));
export const escapeSlack=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export async function readBody(request){
  if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json')||!request.body)throw failure(400,'invalid_body');
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>18000){await reader.cancel();throw failure(400,'body_too_large');}
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }catch{throw failure(400,'invalid_body');}
  finally{reader.releaseLock();}
}
export function parseCursor(value){
  if(value!==null&&value!==''&&!cursorPattern.test(value))throw failure(400,'invalid_cursor');
  return value||'';
}
export function assertQuery(url,allowed){
  for(const k of url.searchParams.keys())if(!allowed.includes(k)||url.searchParams.getAll(k).length!==1)throw failure(400,'invalid_query');
}
