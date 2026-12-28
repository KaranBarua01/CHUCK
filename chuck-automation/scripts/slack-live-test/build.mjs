// Builds the test Worker config from the live one: same variables and switches, none of the live
// data, queue, cron, storage or service bindings.
import {readFileSync,writeFileSync} from 'node:fs';
const live=JSON.parse(readFileSync(new URL('../../wrangler.jsonc',import.meta.url),'utf8').split('\n').filter(l=>!/^\s*\/\//.test(l)).join('\n').replace(/,(\s*[}\]])/g,'$1'));
const vars=Object.fromEntries(Object.entries(live.vars).filter(([k])=>/^CHUCK_(QBO|OPS|OUTCOME|QFR_MEETING|SUPERADMIN|CANONICAL|NUMERIC|INTEGER|REPORT)|^QFR_SLOT/.test(k)));
Object.assign(vars,{CHUCK_QBO_OPS_CHANNEL_ID:'',CHUCK_QBO_APPROVAL_CHANNEL_ID:'',CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID:'',CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID:'',CHUCK_REPORT_PILOT_CHANNEL_ID:'',
  CHUCK_QBO_ATL_CHANNELS_JSON:'{}',CHUCK_QBO_SDR_TEAM_CHANNELS_JSON:'["C0SLACKTEST1"]',CHUCK_OUTCOME_FALLBACK_MEMBER_ID:'U0AVDCE4CNB',
  CHUCK_OUTCOME_REMINDERS_JSON:JSON.stringify({...JSON.parse(live.vars.CHUCK_OUTCOME_REMINDERS_JSON),active_from_utc:'2026-12-20T00:00:00Z'})});
writeFileSync(new URL('./wrangler.json',import.meta.url),JSON.stringify({name:'chuck-reminder-test',main:'worker.js',workers_dev:true,preview_urls:false,compatibility_date:live.compatibility_date,minify:true,
  define:live.define,rules:[{type:'Text',globs:['**/*.sql'],fallthrough:true}],observability:{enabled:false},vars,
  durable_objects:live.durable_objects,migrations:live.migrations,d1_databases:[{binding:'CHUCK_DATA_DB',database_name:'chuck-reminder-test',database_id:process.env.TEST_DB_ID||'00000000-0000-0000-0000-000000000000'}],
  queues:{producers:[{binding:'CHUCK_REQUEST_PIPELINE',queue:'chuck-reminder-test'}],consumers:[{queue:'chuck-reminder-test',max_batch_size:1,max_batch_timeout:1,max_retries:6}]}},null,1));
