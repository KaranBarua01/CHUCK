// Local-only on-disk term memory. Restrict filename; atomic replacement.
import {readFileSync,writeFileSync,renameSync,unlinkSync,lstatSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {emptyTermMemory,validateTermMemory} from '../shared/marketTermMemory.js';

const MAX_BYTES=128*1024;
function filePath(path){
 if(typeof path!=='string'||path.length>1024||
  !(basename(path)==='chuck-term-memory.json'||
    basename(path).endsWith('.term-memory.json')))
  throw new TypeError('Use a dedicated *.term-memory.json filename');
 return path;
}
export function readLocalTermMemory(path){
 const target=filePath(path);
 try{
  const stat=lstatSync(target);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BYTES)
   throw new TypeError('Invalid or oversized local term memory file');
  return validateTermMemory(JSON.parse(readFileSync(target,'utf8')));
 }catch(error){
  if(error.code==='ENOENT')return emptyTermMemory();
  if(error instanceof TypeError||error instanceof SyntaxError)
   throw new TypeError('Local term memory invalid: '+error.message);
  throw error;
 }
}
export function saveLocalTermMemory(path,memory){
 const target=filePath(path);
 const validated=validateTermMemory(memory);
 const content=JSON.stringify(validated,null,2)+'\n';
 if(Buffer.byteLength(content)>MAX_BYTES)
  throw new TypeError('Term memory file would exceed 128 KiB');
 try{
  const stat=lstatSync(target);
  if(!stat.isFile()||stat.isSymbolicLink())throw new TypeError('Unsafe memory target');
 }catch(error){if(error.code!=='ENOENT')throw error;}
 const temp=join(dirname(target),'.'+basename(target)+'.'+process.pid+'.tmp');
 let created=false;
 try{
  writeFileSync(temp,content,{encoding:'utf8',mode:0o600,flag:'wx'});
  created=true;
  renameSync(temp,target);
 }finally{
  if(created){try{unlinkSync(temp);}catch(error){if(error.code!=='ENOENT')throw error;}}
 }
 return validated;
}
