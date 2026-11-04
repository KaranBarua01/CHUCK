import test from 'node:test';
import assert from 'node:assert/strict';
import {matchIntelClient} from '../src/features/intelligence/clientScope.js';
import {fetchBremerSourceThread} from '../src/features/intelligence/evidenceArchive.js';

const root='1792077475.664159',replyTs='1792077475.790929';
const channelId='C0BMTE5G97D',workspaceId='T1';
const bot='U0BQ8FXEX0E';
const mid='cb_'+'a'.repeat(40);
test('Data Engine authoritative matcher checks client side only',()=>{
  const env={CHUCK_INTEL_CLIENTS_JSON:JSON.stringify({bremer:['Bremer','Bremer Manufacturing','Brimer'],reliant:['Reliant Manufacturing']})};
  assert.equal(matchIntelClient('Bremer <> Fives - Introduction',env),'bremer');
  assert.equal(matchIntelClient('Bremer Manufacturing - Account Review',env),'bremer');
  assert.equal(matchIntelClient('Reliant Manufacturing <> Buyer',env),'reliant');
  assert.equal(matchIntelClient('Other Supplier <> Bremer - Introduction',env),null);
  assert.equal(matchIntelClient('Bremer Products <> Buyer - Introduction',env),null);
  assert.equal(matchIntelClient('InsideJob <> Bremer',env),null);
  assert.equal(matchIntelClient('Corey Associates meets Bremer',env),null);
});
test('CHUCK confirmation is excluded but Circleback summary and human replies stay lossless',async()=>{
  const messages=[
    {ts:root,user:'U0B4Q20EP71',text:'<https://circleback.ai/meetings/x|*Bremer <> Fives - Introduction*>'},
    {ts:replyTs,user:'U0B4Q20EP71',text:'*Overview*\n• Customer requires precise machine dimensions'},
    {ts:'1792077475.850000',user:'Uhuman',thread_ts:root,text:'Additional detail from buyer'},
    {ts:'1792077475.999999',user:bot,thread_ts:root,
      text:'CHUCK: Circleback summary received and archived\nClient: bremer\nMeeting ID: '+mid+'\nMessages archived: 3'}
  ];
  const env={SLACK_BOT_TOKEN:'test',CHUCK_SLACK_BOT_USER_ID:bot};
  const fetchImpl=async()=>Response.json({ok:true,messages,has_more:false,response_metadata:{next_cursor:''}});
  const source=await fetchBremerSourceThread(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.deepEqual(source.map(m=>m.ts),messages.slice(0,3).map(m=>m.ts));
  assert.equal(source[1].text,messages[1].text);
  assert.equal(source[2].text,messages[2].text);
  const withoutAck=await fetchBremerSourceThread(env,{workspaceId,channelId,rootTs:root},{
    fetchImpl:async()=>Response.json({ok:true,messages:messages.slice(0,3),has_more:false,response_metadata:{next_cursor:''}})
  });
  assert.deepEqual(source,withoutAck);
});
test('another participant quoting a receipt is not removed from source archive',async()=>{
  const msgs=[
    {ts:root,user:'U0B4Q20EP71',text:'<https://circleback.ai/meetings/x|*Bremer <> Fives - Introduction*>'},
    {ts:replyTs,user:'Uhuman',thread_ts:root,text:'CHUCK: Circleback summary received and archived\nMeeting ID: '+mid}
  ];
  const result=await fetchBremerSourceThread({SLACK_BOT_TOKEN:'t',CHUCK_SLACK_BOT_USER_ID:bot},
    {workspaceId,channelId,rootTs:root},{
      fetchImpl:async()=>Response.json({ok:true,messages:msgs,has_more:false,response_metadata:{next_cursor:''}})
    });
  assert.equal(result.length,2);
});
