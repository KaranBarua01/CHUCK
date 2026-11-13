// Centralized signed-Slack-origin channel policy for company-wide QBO commands.
// Role authorization lives separately in org_people and SDR mapping lookups.
// A private Slack channel is not sufficient proof of an employee's permission.
const val=v=>String(v??'').trim();
const enabled=v=>val(v).toLowerCase()==='true';
export const qboCompanyRolloutEnabled=env=>enabled(env?.CHUCK_QBO_COMPANY_ROLLOUT_ENABLED);
export const isSlackDirectMessage=channel=>/^D[A-Z0-9]{8,}$/.test(val(channel));
const isChannel=id=>/^C[A-Z0-9]{8,}$/.test(val(id));
export function qboSdrTeamChannelIds(env){
  let channelMap={},extra=[];
  try{channelMap=JSON.parse(val(env?.CHUCK_QBO_ATL_CHANNELS_JSON)||'{}')}catch{}
  try{extra=JSON.parse(val(env?.CHUCK_QBO_SDR_TEAM_CHANNELS_JSON)||'[]')}catch{}
  return [...new Set([
    ...(channelMap&&typeof channelMap==='object'&&!Array.isArray(channelMap)
      ?Object.values(channelMap):[]),
    ...(Array.isArray(extra)?extra:[])
  ].map(val).filter(isChannel))];
}
export const qboIsTestOrigin=(env,channel)=>Boolean(
  val(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID)&&
  val(channel)===val(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID));
export function qboProductionSourceAllowed(env,channel){
  const id=val(channel);
  return Boolean(qboCompanyRolloutEnabled(env)&&id&&!qboIsTestOrigin(env,id)&&
    (isSlackDirectMessage(id)||qboSdrTeamChannelIds(env).includes(id)));
}
export function qboIntakeOriginAllowed(env,channel){
  return qboIsTestOrigin(env,channel)||qboProductionSourceAllowed(env,channel);
}
export function qboOpsInvocationAllowed(env,channel){
  const id=val(channel);
  return Boolean(qboCompanyRolloutEnabled(env)&&
    (isSlackDirectMessage(id)||(isChannel(id)&&id===val(env?.CHUCK_QBO_OPS_CHANNEL_ID))));
}
export function qboMeetingFinderInvocationAllowed(env,channel){
  const id=val(channel);
  return Boolean(qboCompanyRolloutEnabled(env)&&isChannel(id)&&
    [val(env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID),
     val(env?.CHUCK_QBO_OPS_CHANNEL_ID)].includes(id));
}
export function isAuthorizedSdrPerson(person){
  return Number(person?.active)===1&&person?.team==='SDR'&&person?.role==='SDR';
}
export function isAuthorizedOpsPerson(person){
  return Number(person?.active)===1&&person?.team==='APM'&&['APM','PM'].includes(person?.role);
}
export function isAuthorizedFinderPerson(person){
  return Number(person?.active)===1&&(
    (person?.team==='SDR'&&['SDR','ATL','TL'].includes(person?.role))||
    isAuthorizedOpsPerson(person));
}
