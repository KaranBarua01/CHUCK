/**
 * One-time read-only connection check for all configured SAGI workspaces.
 * API keys MUST arrive via environment secret, never CLI arguments or files.
 * Does not ingest calls into D1 and deliberately discards personal fields.
 */
import {pathToFileURL} from 'node:url';
import {probeSagiWorkspaces} from '../../src/features/sagi/workspaceProbe.js';
import {SAGI_WORKSPACES} from '../../src/features/sagi/workspaceConfig.js';

export async function runAllSagiWorkspaceProbes({secretJson,env,fetchPage,pauseMs=250}={}){
 const summary=[];
 let offset=0,rateLimited=false;
 while(offset<SAGI_WORKSPACES.length){
  const result=await probeSagiWorkspaces({secretJson,env,offset,batchSize:5,
   ...(fetchPage?{fetchPage}:{}),pauseMs});
  summary.push(...result.results);
  if(result.rateLimited){rateLimited=true;offset=result.nextOffset;break;}
  if(result.nextOffset<=offset)throw new Error('SAGI_PROBE_NO_PROGRESS');
  offset=result.nextOffset;
 }
 return {schema:'SAGI_CONNECTION_AUDIT/v1',totalWorkspaces:SAGI_WORKSPACES.length,
  checked:summary.length,connected:summary.filter(x=>x.status==='connected').length,
  failed:summary.filter(x=>x.status!=='connected').length,rateLimited,
  nextOffset:offset,summary};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await runAllSagiWorkspaceProbes({env:process.env});
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  if(result.failed||result.checked!==SAGI_WORKSPACES.length)process.exitCode=1;
 }catch{
  process.stderr.write('SAGI probe could not complete. Credentials/records were not printed.\n');
  process.exitCode=1;
 }
}
