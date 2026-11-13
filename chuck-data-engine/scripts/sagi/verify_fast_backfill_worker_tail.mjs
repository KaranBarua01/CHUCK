// Read-only observation of the existing production Worker. Prints only
// whitelisted numeric D1 counts and safe high-level synchronization status.
// All other Worker tail data is discarded, never uploaded or printed.
import {spawn} from 'node:child_process';
const binary='./node_modules/.bin/wrangler';
const child=spawn(binary,['tail','chuck-data-engine','--format','json'],{
 env:process.env,stdio:['ignore','pipe','pipe']
});
let buf='',seen=false,summaryCount=0;
const timeout=setTimeout(()=>{
 console.log('SAGI_FAST_TAIL_RESULT=NO_VERIFIED_EVENT_SEEN');
 child.kill('SIGTERM');
},660000);
child.stdout.setEncoding('utf8');
child.stdout.on('data',chunk=>{
 buf+=chunk;if(buf.length>200000)buf=buf.slice(-100000);
 const lines=buf.split('\n');buf=lines.pop()||'';
 for(const line of lines){
  const count=line.match(/SAGI_BREMER_VERIFIED_D1_ROWS=([0-9]+)/);
  const safe=line.match(/SAGI_FAST_BACKFILL(?:.*)(?:"status"\\s*:\\s*"([a-z_]+)")/);
  if(safe&&summaryCount++<20)console.log('SAGI_FAST_TAIL_STATUS='+safe[1]);
  if(count){
   const value=Number(count[1]);
   console.log('SAGI_BREMER_VERIFIED_D1_ROWS='+value);
   if(Number.isSafeInteger(value)&&value>2){
    console.log('SAGI_FAST_TAIL_RESULT=VERIFIED_D1_NEW_ROWS');
    seen=true;clearTimeout(timeout);child.kill('SIGTERM');return;
   }
  }
 }
});
child.stderr.on('data',()=>{}); // Suppress all potentially sensitive debug output.
child.on('error',()=>{clearTimeout(timeout);process.exitCode=1;console.log('SAGI_FAST_TAIL_RESULT=START_FAILED')});
child.on('exit',()=>{
 clearTimeout(timeout);
 if(!seen){console.log('SAGI_FAST_TAIL_RESULT=NOT_CONFIRMED');process.exitCode=1;}
});
