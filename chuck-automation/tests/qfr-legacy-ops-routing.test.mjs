import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverVerifiedLegacyQfrOps,legacyOpsCard} from '../src/scheduling/legacyQfrOps.js';

const row=(id,qbo='NDA')=>({id,qbo,account:'Bremer',company_name:'Example Manufacturing',
  prospect_name:'Example Buyer',booked_date:'2026-11-25',refresh_run_id:'SCHEDULE_202611252130',
  workflow_delivery_json:'{}'});
function fixture(initial=[row('1171')]){
  const entries=initial.map(x=>({...x})),posts=[];
  const db={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},
    async all(){return {results:entries.filter(x=>x.refresh_run_id===this.args[0]&&
      ['NDA','RFQ'].includes(x.qbo)&&x.booked_date>=this.args[1]&&
      !['SENT','CLAIMED'].includes(JSON.parse(x.workflow_delivery_json).QFR_OPS_HANDOFF?.status))}},
    async run(){
      const [path,newJson,id,runId,old]=this.args;
      assert.equal(path,'$.QFR_OPS_HANDOFF');
      const e=entries.find(x=>x.id===id&&x.refresh_run_id===runId&&x.workflow_delivery_json===old);
      if(!e)return {meta:{changes:0}};
      e.workflow_delivery_json=JSON.stringify({...JSON.parse(old),QFR_OPS_HANDOFF:JSON.parse(newJson)});
      return {meta:{changes:1}};
    }
  }}};
  return {entries,posts,db,env:{CHUCK_DATA_DB:db,CHUCK_QBO_OPS_CHANNEL_ID:'C0BHCU4DH4L',
    SLACK_BOT_TOKEN:'test'},post:async(token,channel,text,opts)=>{
      posts.push({channel,text,opts});return {ts:'1795610000.000001'};
    }};
}
test('legacy card refuses malformed and CHUCK-owned IDs; no fake approval',()=>{
  assert.equal(legacyOpsCard(row('A7')),'');
  assert.equal(legacyOpsCard(row('261125-1')),'');
  assert.match(legacyOpsCard(row('1171')),/Legacy QFR/);
  assert.doesNotMatch(legacyOpsCard(row('1171')),/Approved by TL/);
});
test('successfully refreshed NDA and RFQ post once at top level, without approval actions',async()=>{
  const f=fixture([row('1171'),row('1172','RFQ')]);
  const runId='SCHEDULE_202611252130';
  const result=await deliverVerifiedLegacyQfrOps(f.env,runId,{post:f.post});
  assert.equal(result.sent,2);
  assert.equal(f.posts.length,2);
  assert.ok(f.posts.every(x=>x.channel==='C0BHCU4DH4L'&&!x.opts.threadTs));
  assert.ok(f.entries.every(x=>JSON.parse(x.workflow_delivery_json).QFR_OPS_HANDOFF.status==='SENT'));
  const second=await deliverVerifiedLegacyQfrOps(f.env,runId,{post:f.post});
  assert.equal(second.sent,0);assert.equal(f.posts.length,2);
});
test('unknown Slack outcome stays CLAIMED and is never blindly duplicated',async()=>{
  const f=fixture();
  const post=async()=>{throw Error('network uncertain')};
  const once=await deliverVerifiedLegacyQfrOps(f.env,'SCHEDULE_202611252130',{post});
  assert.equal(once.failed,1);
  assert.equal(JSON.parse(f.entries[0].workflow_delivery_json).QFR_OPS_HANDOFF.status,'CLAIMED');
  const again=await deliverVerifiedLegacyQfrOps(f.env,'SCHEDULE_202611252130',{post});
  assert.equal(again.failed,0);
});
test('preview or invalid run IDs never trigger Ops posts',async()=>{
  const f=fixture();
  const out=await deliverVerifiedLegacyQfrOps(f.env,'EOD_PREVIEW_20261125',{post:f.post});
  assert.equal(out.status,'invalid-refresh-run');
  assert.equal(f.posts.length,0);
});
