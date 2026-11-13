import test from 'node:test';
import assert from 'node:assert/strict';
import {handleLynxOtpDispatch} from '../src/features/lynxOtpDispatch.js';
const url='https://chuck-automation.internal/internal/lynx-otp/deliver';
const secret='s'.repeat(48);
const member='U012345678A';
const request=(body,token=secret,method='POST')=>new Request(url,{
 method,headers:{'Content-Type':'application/json','x-lynx-otp-dispatch':token},
 ...(method==='POST'?{body:JSON.stringify(body)}:{})
});
test('CHUCK OTP dispatch remains disabled by default and never posts',async()=>{
 let calls=0;
 const r=await handleLynxOtpDispatch(request({slackMemberId:member,otp:'23456789'}),{
  SLACK_BOT_TOKEN:'xoxb-fake',LYNX_OTP_DISPATCH_TOKEN:secret
 },{send:()=>{calls++}});
 assert.equal(r.status,404);assert.equal(calls,0);
});
test('incorrect service token fails closed with no DM or OTP disclosure',async()=>{
 const env={LYNX_OTP_DISPATCH_ENABLED:'true',LYNX_OTP_DISPATCH_TOKEN:secret,
  SLACK_BOT_TOKEN:'xoxb-long-fake-token'};
 let count=0;
 const r=await handleLynxOtpDispatch(request({slackMemberId:member,otp:'23456789'},'bad'.repeat(20)),env,{
  send:()=>{count++}
 });
 assert.equal(r.status,404);assert.equal(count,0);
 assert(!JSON.stringify(await r.json()).includes('23456789'));
});
test('verified private request delivers exactly to selected Slack member and never echoes code',async()=>{
 const env={LYNX_OTP_DISPATCH_ENABLED:'true',LYNX_OTP_DISPATCH_TOKEN:secret,
  SLACK_BOT_TOKEN:'xoxb-long-fake-token'};
 let sent;
 const r=await handleLynxOtpDispatch(request({slackMemberId:member,otp:'23456789'}),env,{
  send:async (bot,user,otp)=>{sent={bot,user,otp}}
 });
 assert.equal(r.status,200);
 assert.deepEqual(sent,{bot:env.SLACK_BOT_TOKEN,user:member,otp:'23456789'});
 assert.deepEqual(await r.json(),{ok:true});
});
test('malformed input and Slack failures never return the OTP',async()=>{
 const env={LYNX_OTP_DISPATCH_ENABLED:'true',LYNX_OTP_DISPATCH_TOKEN:secret,
  SLACK_BOT_TOKEN:'xoxb-long-fake-token'};
 const malformed=await handleLynxOtpDispatch(request({slackMemberId:member,otp:'123456'}),env);
 assert.equal(malformed.status,400);
 const failed=await handleLynxOtpDispatch(request({slackMemberId:member,otp:'23456789'}),env,{
  send:async()=>{throw Error('Slack private 23456789')}
 });
 assert.equal(failed.status,503);
 assert(!JSON.stringify(await failed.json()).includes('23456789'));
});
