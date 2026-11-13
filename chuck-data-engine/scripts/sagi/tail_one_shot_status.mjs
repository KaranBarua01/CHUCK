import {spawn} from 'node:child_process';
const exe='./node_modules/.bin/wrangler';
const p=spawn(exe,['tail','chuck-data-engine','--format','json','--search','SAGI_FIRST_PAGE_ONCE'],{
 env:process.env,stdio:['ignore','pipe','pipe']
});
let buf='',seen=false,partial='';
const expire=setTimeout(()=>{console.log('SAGI_ONE_SHOT_TAIL=NO_EVENT_SEEN');p.kill('SIGTERM')},210000);
p.stdout.setEncoding('utf8');
p.stdout.on('data',s=>{
 buf+=s;if(buf.length>200000)buf=buf.slice(-100000);
 const lines=buf.split('\n');buf=lines.pop()||'';
 for(const line of lines){
  // Never print the raw tail JSON (other Workers traffic is sensitive).
  const status=line.match(/SAGI_FIRST_PAGE_ONCE=(verified|already_has_data|already_attempted|disabled)/);
  const error=line.match(/SAGI_FIRST_PAGE_ONCE_ERROR=([A-Z0-9_]+)/);
  const count=line.match(/SAGI_BREMER_D1_ROWS=([0-9]+)/);
  if(count)console.log('SAGI_BREMER_D1_ROWS='+count[1]);
  if(status){console.log('SAGI_ONE_SHOT_TAIL_STATUS='+status[1]);seen=true;clearTimeout(expire);p.kill('SIGTERM');return}
  if(error){console.log('SAGI_ONE_SHOT_TAIL_ERROR='+error[1]);seen=true;clearTimeout(expire);p.kill('SIGTERM');return}
 }
});
p.stderr.on('data',()=>{}); // Suppress potentially sensitive debug output.
p.on('error',()=>{console.error('SAGI_TAIL_START_FAILED');process.exitCode=1;clearTimeout(expire)});
p.on('exit',(code)=>{
 clearTimeout(expire);
 if(!seen){console.error('SAGI_ONE_SHOT_TAIL_NOT_CONFIRMED');process.exitCode=1}
});
