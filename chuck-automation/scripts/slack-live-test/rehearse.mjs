// Local rehearsal: the built test Worker in workerd, with a fake Slack. Nothing leaves this machine.
// Needs miniflare 4 in /tmp/mf (npm i miniflare@4).
import {createRequire} from 'node:module';const {Miniflare,Response}=createRequire('/tmp/mf/')('miniflare');
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
const cfg=JSON.parse(readFileSync(new URL('./wrangler.json',import.meta.url))),dir=process.argv[2],KARAN='U0AVDCE4CNB',SECRET='rehearsal';
const sql=readdirSync(dir).find(f=>f.endsWith('.sql'));
const msgs=new Map(),views=new Map(),calls=[];let seq=0,last;
const box=c=>msgs.get(c)||msgs.set(c,[]).get(c);
const fake=async req=>{
  const u=new URL(req.url);assert.equal(u.hostname,'slack.com');const m=u.pathname.replace('/api/',''),text=await req.text(),b=text?JSON.parse(text):Object.fromEntries(u.searchParams);calls.push([m,b]);
  const r=(()=>{switch(m){
    case 'auth.test':return {team:'T',user:'bot',user_id:'U0TESTBOT01',bot_id:'B0TESTBOT01'};
    case 'conversations.create':assert.equal(b.is_private,true);return {channel:{id:'C0TESTCHAN1'}};
    case 'conversations.invite':assert.equal(b.users,KARAN);return {};
    case 'conversations.archive':return {};
    case 'conversations.open':assert.equal(b.users,KARAN);return {channel:{id:'D0KARANDM01'}};
    case 'chat.postMessage':{assert.ok(['C0TESTCHAN1','D0KARANDM01'].includes(b.channel),b.channel);const ts=Math.floor(Date.now()/1000)+'.'+String(++seq).padStart(6,'0');box(b.channel).push({ts,...b,edits:0});return {ts,channel:b.channel};}
    case 'chat.update':{const x=box(b.channel).find(x=>x.ts===b.ts);x.edits++;x.blocks=b.blocks;x.text=b.text;return {ts:b.ts};}
    case 'chat.postEphemeral':assert.equal(b.user,KARAN);return {};
    case 'views.open':case 'views.push':case 'views.update':{const id=b.view_id||'V'+(++seq);views.set(id,b.view);last=id;return {view:{id,...b.view}};}
    default:throw Error('unexpected '+m);}})();
  return Response.json({ok:true,...r});
};
const mf=new Miniflare({modules:[{type:'ESModule',path:'worker.js',contents:readFileSync(dir+'/worker.js','utf8')},{type:'Text',path:sql,contents:readFileSync(dir+'/'+sql,'utf8')}],
  compatibilityDate:'2026-08-06',bindings:{...cfg.vars,TEST_KEY:'k',SLACK_BOT_TOKEN:'x',SLACK_SIGNING_SECRET:SECRET},d1Databases:['CHUCK_DATA_DB'],
  durableObjects:{CONVERSATION_STATE:{className:'ConversationStateDO',useSQLite:true}},queueProducers:{CHUCK_REQUEST_PIPELINE:'q'},queueConsumers:{q:{maxBatchSize:1,maxBatchTimeout:0}},outboundService:fake});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const step=async s=>{const r=await (await mf.dispatchFetch('https://t/test/'+s,{method:'POST',headers:{'x-test-key':'k'}})).json();assert.ok(r.ok,s+': '+r.error);await wait(1500);return r.result;};
const send=async p=>{const body='payload='+encodeURIComponent(JSON.stringify({user:{id:KARAN},team:{id:'T1'},...p})),ts=String(Math.floor(Date.now()/1000));
  const r=await mf.dispatchFetch('https://t/slack/interactions',{method:'POST',body,headers:{'content-type':'application/x-www-form-urlencoded','x-slack-request-timestamp':ts,'x-slack-signature':'v0='+createHmac('sha256',SECRET).update(`v0:${ts}:${body}`).digest('hex')}});
  assert.equal(r.status,200);const j=await r.json().catch(()=>({}));await wait(1800);return j;};
const buttons=m=>m.blocks.flatMap(b=>[...(b.elements||[]),...(b.accessory?[b.accessory]:[])]).filter(e=>e.type==='button');
const click=(m,c,label,n=0)=>send({type:'block_actions',trigger_id:'t',channel:{id:c},actions:[buttons(m).filter(b=>b.text.text===label)[n]]});
const submit=(fields)=>{const v=views.get(last),values={};for(const [k,x] of Object.entries(fields))values[k]={[k]:k==='notes'?{value:x}:{selected_option:x?{value:x}:null}};return send({type:'view_submission',view:{id:last,callback_id:v.callback_id,private_metadata:v.private_metadata,state:{values}}});};
const outcome=async()=>{const r=await submit({meeting_disposition:'ATTENDANCE',prospect_showed:'YES',client_showed:'YES',rating:'8',notes:''});assert.equal(r.response_action,'clear',JSON.stringify(r));};
const say=m=>(m.blocks||[]).map(b=>b.text?.text||'').filter(Boolean).join(' / ');
const C='C0TESTCHAN1',D='D0KARANDM01',find=t=>box(C).find(m=>say(m).includes(t));
try{
  assert.equal((await mf.dispatchFetch('https://t/test/setup',{method:'POST'})).status,404,'no key, no access');
  console.log('setup',await step('setup'));await step('setup');assert.equal(calls.filter(c=>c[0]==='conversations.create').length,1);
  console.log('reminders',await step('reminders'));assert.equal(box(C).length,2);box(C).forEach(m=>console.log('  ',say(m),buttons(m).map(b=>b.text.text)));
  const one=find('Test One'),two=find('Test Two');
  await click(one,C,'Update Outcome');assert.equal(views.get(last).callback_id,'chuck_ops_meeting_outcome_v1');await outcome();console.log('saved ->',say(one));assert.match(say(one),/Updated/);
  await click(two,C,'Notify AM');const opts=views.get(last).blocks[1].element.options.map(o=>o.value);assert.deepEqual(opts,[KARAN]);
  assert.equal((await submit({assigned_am:KARAN})).response_action,'clear');console.log('assigned ->',say(two));assert.match(say(two),/please update/);
  assert.equal(box(D).length,1);console.log('dm',say(box(D)[0]));await click(box(D)[0],D,'Update Outcome');await outcome();console.log('dm saved ->',say(box(D)[0]),'|',say(two));assert.match(say(box(D)[0]),/Updated/);assert.match(say(two),/Updated/);
  console.log('list',await step('list'));const list=find('2 Meeting Outcomes Pending');console.log('  ',say(list),buttons(list).map(b=>b.text.text));
  await click(list,C,'Update Outcome');await outcome();console.log('  ->',say(list));await click(list,C,'Update Outcome');await outcome();console.log('  ->',say(list));assert.match(say(list),/All meeting outcomes updated/);
  const s=await step('state');console.log(JSON.stringify(s,null,1).slice(0,2600));
  console.log('other channel posts',box(C).map(m=>m.text.slice(0,60)));
  assert.deepEqual([...msgs.keys()].sort(),[C,D]);console.log('cleanup',await step('cleanup'));
  console.log('Slack methods used',[...new Set(calls.map(c=>c[0]))].join(', '));console.log('REHEARSAL PASSED');
}finally{await mf.dispose();}
