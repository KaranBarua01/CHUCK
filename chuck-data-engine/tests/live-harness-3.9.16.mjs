import { handleSlackEvent } from '../src/integrations/slack/router.js';
import { build3916BaseSnapshot, TEST_ENV } from './fixture-3.9.16.mjs';

export const FIXED_NOW_3916 = Date.UTC(2026, 8, 11, 18, 0, 0);
let sequence3916 = 0;

function json(body, status=200, headers={}) {
  return new Response(JSON.stringify(body), { status, headers:{'content-type':'application/json', ...headers} });
}

function blankLearningRegistry() {
  return { version:2, updatedAt:0, aliases:[], candidates:[], entityCandidates:[], observations:[], feedbackEvents:[], regressionFixtures:[], audit:[], intentFailures:[], commandPatterns:[] };
}

function hash(value) {
  let h = 0x811c9dc5;
  for (const ch of String(value || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

export function fakeDurableNamespace3916() {
  const objects = new Map();
  const getState = name => {
    if (!objects.has(name)) objects.set(name, { claim:null, counter:0, value:undefined, timeline:[], memory:null, learning:blankLearningRegistry() });
    return objects.get(name);
  };
  const api = {
    _objects: objects,
    inspect() { return objects; },
    getByName(name) {
      const st = getState(name);
      return { async fetch(url, init={}) {
        const u = new URL(url); const method = String(init.method || 'GET').toUpperCase(); let body = {};
        if (init.body) { try { body = JSON.parse(init.body); } catch {} }
        if (u.pathname === '/infra/claim') {
          const now = Date.now();
          if (st.claim && (!st.claim.expiresAt || st.claim.expiresAt > now)) return json({ duplicate:true, claimedAt:st.claim.claimedAt, status:st.claim.status || 'PROCESSING' });
          st.claim = { claimedAt:now, expiresAt:now + Math.max(1,Number(body.ttlSeconds||600))*1000, claimOwner:body.claimOwner||'', requestId:body.requestId||'', status:'PROCESSING' };
          return json({ duplicate:false, claimedAt:now, status:'PROCESSING' });
        }
        if (u.pathname === '/infra/counter') {
          const limit=Math.max(1,Number(body.limit||1)); if(st.counter>=limit)return json({allowed:false,count:st.counter,limit}); st.counter++; return json({allowed:true,count:st.counter,limit});
        }
        if (u.pathname === '/infra/value') {
          if(method==='GET') return st.value===undefined?json({error:'No runtime value'},404):json({value:structuredClone(st.value)});
          if(method==='PUT'){st.value=structuredClone(body.value);return json({ok:true});}
          if(method==='DELETE'){st.value=undefined;return json({ok:true});}
        }
        if (u.pathname === '/infra/timeline') {
          if(method==='GET'){
            const before=String(u.searchParams.get('before')||'');
            const rows=before?st.timeline.filter(x=>Number(x.source_ts)<Number(before)):st.timeline;
            return rows.length?json({entry:structuredClone(rows.at(-1))}):json({error:'No timeline entry'},404);
          }
          if(method==='POST'){st.timeline.push(structuredClone(body.entry));st.timeline.sort((a,b)=>Number(a.source_ts)-Number(b.source_ts));return json({ok:true,count:st.timeline.length});}
          if(method==='DELETE'){st.timeline=[];return json({ok:true});}
        }
        if (u.pathname === '/infra/learning') {
          if(method==='GET') return json({registry:structuredClone(st.learning)});
          if(method!=='POST') return json({error:'Method not allowed'},405);
          const action=String(body.action||'').toLowerCase(); const now=Date.now(); const r=st.learning;
          if(action==='record_observation'){
            const message=String(body.message||'').trim(); if(!message)return json({error:'message is required'},400);
            const type=String(body.observationType||'observation').trim()||'observation'; const key=`${type.toLowerCase()}|${message.toLowerCase()}`;
            let e=r.observations.find(x=>x.key===key); if(!e){e={id:`obs_${hash(key)}`,key,type,message,phrase:String(body.phrase||''),canonicalIntent:String(body.canonicalIntent||''),count:0,requestIds:[],firstSeen:now,lastSeen:now};r.observations.push(e);} e.count++;e.lastSeen=now;if(body.requestId&&!e.requestIds.includes(body.requestId))e.requestIds.push(body.requestId);
            if(e.count>=3 && type==='successful_route' && body.phrase && body.canonicalIntent){const ckey=`routing|${String(body.phrase).toLowerCase()}|${String(body.canonicalIntent).toLowerCase()}`;let c=r.candidates.find(x=>x.key===ckey);if(!c){c={id:`candidate_${hash(ckey)}`,key:ckey,candidateType:'routing',type:'routingCandidate',suggestion:`${body.phrase} -> ${body.canonicalIntent}`,evidenceCount:0,status:'candidate',firstSeen:now,lastSeen:now};r.candidates.push(c);}c.evidenceCount=Math.max(Number(c.evidenceCount||0),e.count);c.lastSeen=now;}
            r.updatedAt=now;return json({ok:true,entry:e,registrySummary:{observations:r.observations.length,feedbackEvents:r.feedbackEvents.length,candidates:r.candidates.length}});
          }
          if(action==='record_feedback'){
            const feedback=String(body.feedback||'').trim(); if(!feedback)return json({error:'feedback is required'},400);
            const e={id:`feedback_${hash(`${body.requestId||''}|${feedback}|${now}`)}`,requestId:String(body.requestId||''),originalInput:String(body.originalInput||''),originalInterpretation:String(body.originalInterpretation||''),feedback,userId:String(body.userId||''),classification:String(body.classification||'correction'),previousIntent:String(body.previousIntent||''),correctedIntent:String(body.correctedIntent||''),previousPlan:body.previousPlan||null,correctedPlan:body.correctedPlan||null,phrase:String(body.phrase||feedback),evidence:body.evidence||null,at:now};r.feedbackEvents.push(e);r.updatedAt=now;return json({ok:true,entry:e,registrySummary:{observations:r.observations.length,feedbackEvents:r.feedbackEvents.length}});
          }
          if(action==='suggest_rule'){const suggestion=String(body.suggestion||'').trim();let e={id:`candidate_${hash(suggestion)}`,suggestion,evidenceCount:1,status:'candidate'};r.candidates.push(e);r.updatedAt=now;return json({ok:true,entry:e});}
          if(action==='entity_candidate'){const pattern=String(body.pattern||'');const replacement=String(body.replacement||'');let e={id:`entity_${hash(pattern+replacement)}`,pattern,replacement,evidenceCount:1,status:'candidate'};r.entityCandidates.push(e);r.updatedAt=now;return json({ok:true,entry:e});}
          if(action==='observe_alias'){const pattern=String(body.pattern||'');const replacement=String(body.replacement||'');let e={id:`alias_${hash(pattern+replacement)}`,pattern,replacement,active:Boolean(body.active),version:1,evidenceCount:1};r.aliases.push(e);r.updatedAt=now;return json({ok:true,entry:e});}
          if(action==='alias_applied'){return json({ok:true});}
          if(action==='record_command'){return json({ok:true});}
          return json({ok:true});
        }
        if (u.pathname === '/state') {
          if(method==='GET') return st.memory?json(structuredClone(st.memory)):json({error:'No conversation state'},404);
          if(method==='PUT') {
            const incoming=structuredClone(body.memory||null); if(!incoming)return json({error:'Invalid conversation state'},400);
            const currentVersion=Number(st.memory?.version||0); const expected=body.expectedVersion;
            if(expected!==undefined && expected!==null && Number(expected)!==currentVersion) return json({ok:false,conflict:true,currentVersion,memory:structuredClone(st.memory)},409);
            incoming.version=currentVersion+1; st.memory=incoming; return json({ok:true,version:incoming.version,memory:structuredClone(incoming)});
          }
          if(method==='DELETE'){st.memory=null;return json({ok:true});}
        }
        return json({error:'Not found'},404);
      }};
    }
  };
  return api;
}

export function build3916Snapshot(){
  const snapshot = structuredClone(build3916BaseSnapshot());
  for (const name of ['Equimin', 'Orion', 'Lethbridge']) if (!snapshot.accounts.includes(name)) snapshot.accounts.push(name);
  snapshot.accountAliases ||= {};
  for (const name of snapshot.accounts) snapshot.accountAliases[String(name).toLowerCase()] ||= name;
  for (const meeting of snapshot.meetings || []) {
    if (!Number.isFinite(Number(meeting.startEpoch)) && /^\d{4}-\d{2}-\d{2}$/.test(String(meeting.actualDate || ""))) {
      const [year,month,day] = String(meeting.actualDate).split("-").map(Number);
      meeting.startEpoch = Date.UTC(year, month - 1, day, 16, 0, 0);
      meeting.endEpoch = meeting.startEpoch + 30 * 60 * 1000;
    }
  }
  return snapshot;
}

export function makeLiveHarness3916(customSnapshot=build3916Snapshot(), overrides={}) {
  const namespace=overrides.CONVERSATION_STATE || fakeDurableNamespace3916();
  const env={...TEST_ENV,CHUCK_AI_ENABLED:'false',CONVERSATION_STATE:namespace,__CHUCK_TEST_TRUTH_SNAPSHOT:customSnapshot,CHUCK_CURRENT_TEAM_LEAD:'Pranil P',SLACK_BOT_USER_ID:'UCHUCK',CHUCK_SLACK_USER_ID:'UCHUCK',CHUCK_SLACK_BOT_ID:'BCHUCK',...overrides};
  return {
    env, namespace,
    async send(text,{channel='D3916',channelType='im',threadTs='',user='U0AVDCE4CNB',eventId,messageTs,type='message',subtype,botId,clientMsgId,postBehavior,routeIntent,runDiagnostics,sendFile,enforceCompletion}={}){
      const n=++sequence3916; const posts=[]; const plans=[]; const results=[]; const ts=messageTs||`9951.${String(n).padStart(6,'0')}`;
      await handleSlackEvent({event_id:eventId||`E3916-${n}`,team_id:'T3916',event:{type,subtype,bot_id:botId,user,channel,channel_type:channelType,text,ts,thread_ts:threadTs||undefined,client_msg_id:clientMsgId||`M3916-${n}`}},env,{
        postSlackMessage:async(_token,targetChannel,body,options={})=>{
          if(typeof postBehavior==='function') return postBehavior({attempt:posts.length+1,targetChannel,body,options,posts});
          posts.push({channel:targetChannel,text:body,options}); return {ok:true,ts:`9961.${n}.${posts.length}`};
        },
        planObserver:async p=>plans.push(structuredClone(p)), resultObserver:async r=>results.push(structuredClone(r)),
        ...(typeof routeIntent==='function'?{routeIntent}:{}),
        ...(typeof runDiagnostics==='function'?{runDiagnostics}:{}),
        ...(typeof sendFile==='function'?{sendFile}:{}),
        ...(enforceCompletion?{enforceCompletion:true}:{})
      });
      return {posts,plans,results,channel,ts,eventId:eventId||`E3916-${n}`};
    }
  };
}

export function joined3916(run){ return (run?.posts||[]).map(x=>x.text).join('\n'); }
