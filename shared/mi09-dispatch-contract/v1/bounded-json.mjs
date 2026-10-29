/** Streaming byte cap shared by existing private Worker boundaries. */
export async function readBoundedJson(message,maxBytes){
 const size=message.headers.get('content-length');if(size!==null&&/^\d+$/.test(size)&&Number(size)>maxBytes){await message.body?.cancel();throw Error('MI09_BODY_TOO_LARGE');}
 const reader=message.body?.getReader();if(!reader)throw Error('MI09_INVALID_JSON');const chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes){await reader.cancel();throw Error('MI09_BODY_TOO_LARGE');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
