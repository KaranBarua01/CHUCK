import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try { await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch (error) { results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function createRuntimeEnv(){
  const store=new Map();
  const namespace={
    getByName(name){
      return {async fetch(url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        const pathname=new URL(url).pathname;
        if(pathname==='/infra/value'){
          if(method==='GET'){
            if(!store.has(name)) return Response.json({error:'missing'},{status:404});
            return Response.json({value:store.get(name)});
          }
          if(method==='PUT'){
            const body=JSON.parse(String(init.body||'{}'));
            store.set(name,body.value);
            return Response.json({ok:true});
          }
        }
        if(pathname==='/infra/claim' && method==='POST'){
          const duplicate=store.has(name);
          if(!duplicate) store.set(name,{claimed:true});
          return Response.json({claimed:!duplicate,duplicate});
        }
        if(pathname==='/infra/timeline'){
          if(method==='POST') return Response.json({ok:true});
          return Response.json({entry:null},{status:404});
        }
        if(pathname==='/state'){
          if(method==='GET') return Response.json({error:'missing'},{status:404});
          if(method==='PUT') return Response.json({ok:true,version:1,memory:JSON.parse(String(init.body||'{}')).memory||{}});
        }
        return Response.json({error:'unsupported',pathname,method},{status:405});
      }};
    }
  };
  return {CONVERSATION_STATE:namespace,SLACK_BOT_TOKEN:'xoxb-test',__store:store};
}

function qboDescriptors(){
  return [
    {kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true},
    {kind:'exact_records',label:'Exact records',instruction:'which exact records?',readOnly:true},
    {kind:'explain',label:'Explain',instruction:'why this answer?',readOnly:true,menuOnly:true}
  ];
}

await test('P0 action bar gives every element a unique Slack action_id', async()=>{
  const {buildAnswerActionBlocks}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const context={env,teamId:'T397',workspaceId:'T397',channelId:'D397',userId:'U397',actorId:'U397'};
  const envelope={answerId:'ans-p01',workspaceId:'T397',channelId:'D397',requesterId:'U397'};
  const blocks=await buildAnswerActionBlocks(context,envelope,qboDescriptors());
  const ids=(blocks[0]?.elements||[]).map(x=>x.action_id);
  assert.equal(ids.length,3);
  assert.equal(new Set(ids).size,ids.length,`Slack action_ids must be unique within the actions block: ${ids.join(', ')}`);
});

await test('rating clarification is preserved instead of rewritten as a zero-result answer', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const base='Which rating do you want me to analyse — SDR Rating, TL Rating, or both?';
  const result={kind:'clarification',summary:base,recordIds:[],rows:[],recordCount:0};
  const plan={intent:'rating_insight',people:['Sunil Gupta'],period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},ratingType:'unknown'};
  const out=buildQualityResponse({baseText:base,result,plan});
  assert.equal(out.text,base);
  assert.deepEqual(out.actionDescriptors,[]);
  assert.doesNotMatch(out.text,/No rated calls/i);
});

await test('invalid_blocks falls back to the same human answer without blocks', async()=>{
  const {reply}=await import('../src/actions/slack/reply.js');
  const env=createRuntimeEnv();
  const calls=[];
  const context={
    env,channelId:'D397',userId:'U397',actorId:'U397',eventId:'EV-P01-FALLBACK',requestId:'REQ-P01-FALLBACK',logicalResponseId:'reply-p01',
    __testPostSlackMessage:async(_token,_channel,text,options={})=>{
      calls.push({text:String(text),options});
      if(calls.length===1){ const error=new Error('Slack chat.postMessage failed: invalid_blocks'); error.slackError='invalid_blocks'; error.status=200; throw error; }
      return {ok:true,ts:'900.2'};
    }
  };
  const text='*204 QBOs* in August 2026.\n169 Meetings · 10 NDAs · 25 RFQs';
  const blocks=[{type:'actions',elements:[{type:'button',action_id:'chuck_response_action_more_detail',text:{type:'plain_text',text:'More detail'},value:'opaque'}]}];
  const result=await reply(context,text,{blocks});
  assert.equal(result.ok,true);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].options.blocks,blocks);
  assert.equal(calls[1].text,text);
  assert.ok(!calls[1].options.blocks,'fallback must remove invalid blocks');
});

await test('standalone buying-signal request is not consumed as a rating clarification answer', async()=>{
  const {interpretConversationTurn}=await import('../src/conversation/engine.js');
  const memory={pendingClarification:{intent:'rating_insight',people:['Sunil Gupta'],period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},ratingType:'unknown',pendingField:'ratingType'},activePlan:{intent:'rating_insight',people:['Sunil Gupta']}};
  const directive=interpretConversationTurn({text:'Ojas buying signals this month',rawText:'Ojas buying signals this month',snapshot:{accounts:[],people:[{sdrName:'Ojas Singh'}],personAliases:{ojas:'Ojas Singh'}},memory});
  assert.equal(directive,null,'complete standalone business requests must bypass stale pending clarification state');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.1 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;

// Release metadata gate for the hotfix build.
{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.1','3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.1','3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
}
