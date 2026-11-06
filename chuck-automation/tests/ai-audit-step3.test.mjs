import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runAuditedAI, parseAiUsage, estimateAiCost,
  readAiUsageSummary
} from '../src/ai/usageAudit.js';

function fake() {
  const saved=[];
  const db={
    prepare(sql) {
      return {
        params:[],bind(...params){this.params=params;return this;},
        async run(){
          if(sql.includes('INSERT INTO chuck_ai_usage_events')) saved.push(this.params);
          return {meta:{changes:1}};
        },
        async all(){
          if(!sql.includes('FROM chuck_ai_usage_events'))throw Error('Unexpected fake query');
          const out=new Map();
          for(const p of saved) {
            const [,when,category,model,success,ms,input,output,total,cost]=p;
            const row=out.get(category)||{category,calls:0,successful:0,failed:0,
              input_tokens:0,output_tokens:0,total_tokens:0,missing_token_usage:0,
              estimated_cost_usd:0,missing_cost_estimates:0};
            row.calls++;row.successful+=success;row.failed+=1-success;
            row.input_tokens+=input||0;row.output_tokens+=output||0;row.total_tokens+=total||0;
            row.estimated_cost_usd+=cost||0;
            row.missing_token_usage+=Number(input===null||output===null);
            row.missing_cost_estimates+=Number(cost===null);
            out.set(category,row);
          }
          return {results:[...out.values()]};
        }
      };
    }
  };
  const env={CHUCK_DATA_DB:db,CHUCK_AI_USAGE_PERSIST_ENABLED:'true',
    CHUCK_AI_INPUT_USD_PER_MILLION:'1.0',CHUCK_AI_OUTPUT_USD_PER_MILLION:'2.0',
    AI:{async run(model,input){return {response:'test response',
      usage:{prompt_tokens:200,completion_tokens:100,total_tokens:300}};}}};
  return {env,saved};
}

test('usage reader distinguishes absent tokens from free calls',()=>{
  assert.deepEqual(parseAiUsage({}),{inputTokens:null,outputTokens:null,totalTokens:null});
  assert.equal(estimateAiCost({},{inputTokens:10,outputTokens:10}),null);
  assert.equal(estimateAiCost({CHUCK_AI_INPUT_USD_PER_MILLION:'1',CHUCK_AI_OUTPUT_USD_PER_MILLION:'2'},
    {inputTokens:200,outputTokens:100}),0.0004);
});

test('successful Workers AI invocation is persisted without prompt or response contents',async()=>{
  const {env,saved}=fake();
  const response=await runAuditedAI(env,'@cf/test',{messages:[{role:'user',content:'SECRET REQUEST'}]},
    'meeting-fallback',{requestId:'req-123'});
  assert.equal(response.response,'test response');
  assert.equal(saved.length,1);
  assert.equal(saved[0][2],'meeting-fallback');
  assert.equal(saved[0][6],200);
  assert.equal(saved[0][7],100);
  assert.equal(saved[0][9],0.0004);
  assert.equal(saved[0][10],'req-123');
  assert.ok(!JSON.stringify(saved).includes('SECRET REQUEST'));
  assert.ok(!JSON.stringify(saved).includes('test response'));
});

test('AI failure is counted and original error propagates unchanged',async()=>{
  const {env,saved}=fake();
  const failure=new Error('test outage');
  env.AI.run=async()=>{throw failure;};
  await assert.rejects(runAuditedAI(env,'@cf/test',{},'semantic-conversation'),error=>error===failure);
  assert.equal(saved[0][4],0);
  assert.equal(saved[0][6],null);
  assert.equal(saved[0][11],'Error');
});

test('aggregated AI usage summary is available by category',async()=>{
  const {env}=fake();
  await runAuditedAI(env,'@cf/test',{},'planner');
  await runAuditedAI(env,'@cf/test',{},'social');
  const summary=await readAiUsageSummary(env,1);
  assert.equal(summary.days,1);
  assert.equal(summary.rows.length,2);
  assert.equal(summary.rows.reduce((n,row)=>n+row.calls,0),2);
});

test('usage persistence off leaves model behavior unchanged',async()=>{
  const {env,saved}=fake();
  env.CHUCK_AI_USAGE_PERSIST_ENABLED='false';
  const result=await runAuditedAI(env,'@cf/test',{},'planner');
  assert.equal(result.response,'test response');
  assert.equal(saved.length,0);
});
