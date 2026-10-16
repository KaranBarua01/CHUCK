// CQI-02-VAULT Slack review relay for existing CHUCK Automation ingress.
// Called ONLY after Slack's signing-secret verification in app.js and the
// ordinary durable event de-duplication in the main Slack router.
// There is NO standalone public CQI webhook, new Worker, or UI dependency.
const JSON_HEADERS={'content-type':'application/json; charset=utf-8'};

function parseAction(text,botId){
  if(typeof text!=='string'||!botId)return null;
  const trimmed=text.trim();
  // Slack may serialize a mention as <@U_ID> or <@U_ID|display-name>.
  // Only an exact leading mention of the configured CHUCK bot is accepted.
  const mention=/^<@([A-Z0-9_-]+)(?:[|][^>]{1,64})?>/i.exec(trimmed);
  if(!mention||mention[1]!==botId)return null;
  const command=trimmed.slice(mention[0].length).trim();
  if(/^(?:question approved|question rejected:\s*\S[\s\S]*)$/i.test(command))
    return {kind:'question',command};
  if(/^answer:\s*\S[\s\S]*$/i.test(command))
    return {kind:'viktor',command};
  if(/^(?:answer approved|answer rejected:\s*\S[\s\S]*)$/i.test(command))
    return {kind:'answer',command};
  return null;
}

export async function handleCqiReviewThread(payload,env){
  if(String(env?.CQI_REVIEW_ENABLED||'').toLowerCase()!=='true')return {handled:false};
  const evt=payload?.event;
  if(!evt||!['app_mention','message'].includes(evt.type)||
     !evt.user||!evt.channel||!evt.thread_ts||!evt.ts||
     evt.ts===evt.thread_ts)return {handled:false};
  if(evt.channel!==env.CQI_REVIEW_CHANNEL_ID)return {handled:false};
  const botId=env.CQI_CHUCK_BOT_USER_ID||env.CHUCK_SLACK_BOT_USER_ID;
  const action=parseAction(evt.text,botId);
  if(!action)return {handled:false};

  // This is a SECOND, owner-controlled configuration gate, not a substitute
  // for verified human identity or Slack request signatures. An existing
  // reviewer ID and channel in Wrangler are only proposed routing values.
  // An operator must explicitly confirm an EXACT reviewer/channel binding
  // before enabled CQI commands may reach VAULT. Default absent = DENY.
  const verifiedReviewBinding=
    env.CQI_REVIEW_OWNER_AUTHORIZED==='true' &&
    typeof env.CQI_REVIEW_CONFIRMED_ATL_USER_ID==='string' &&
    env.CQI_REVIEW_CONFIRMED_ATL_USER_ID.length>0 &&
    env.CQI_REVIEW_CONFIRMED_ATL_USER_ID===env.CQI_ATL_USER_ID &&
    typeof env.CQI_REVIEW_CONFIRMED_CHANNEL_ID==='string' &&
    env.CQI_REVIEW_CONFIRMED_CHANNEL_ID.length>0 &&
    env.CQI_REVIEW_CONFIRMED_CHANNEL_ID===env.CQI_REVIEW_CHANNEL_ID;
  if(!verifiedReviewBinding)
    return {handled:true,message:'CQI reviewer and private review destination are not operator-confirmed; no review command was forwarded.'};

  // Slack identities are taken only from the signed Event API envelope.
  // Human ATL alone can decide questions/answers; ALL bot-authored approvals
  // fail closed, including a bot_message carrying the ATL's user ID.
  const isBotMessage=Boolean(evt.bot_id||evt.subtype==='bot_message');
  const isATL=evt.user===env.CQI_ATL_USER_ID &&
    !isBotMessage && !evt.subtype;
  // Viktor is a Slack BOT. Match both its app bot_id and its user_id;
  // trusting a shared user display name or a bot_id on its own is unsafe.
  // Other message subtypes (edits, deletes, files) never issue commands.
  const isViktor=evt.user===env.CQI_VIKTOR_USER_ID &&
    typeof env.CQI_VIKTOR_BOT_ID==='string' &&
    env.CQI_VIKTOR_BOT_ID.length>0 &&
    evt.bot_id===env.CQI_VIKTOR_BOT_ID &&
    (!evt.subtype||evt.subtype==='bot_message');
  if(action.kind==='viktor' ? !isViktor : !isATL)
    return {handled:true,message:'This review command requires the designated reviewer for the current step.'};

  if(!env.CQI_VAULT || !env.CQI_REVIEW_CLIENT_ID ||
     !env.CQI_SLACK_ATL_TOKEN||!env.CQI_SLACK_VIKTOR_TOKEN)
    return {handled:true,message:'CQI review routing is not configured yet; no approval or answer was recorded.'};

  const destination=action.kind==='question'?'/v1/reviews/question-decision':
    action.kind==='viktor'?'/v1/handoffs/slack-viktor-reply':
    '/v1/reviews/thread-answer-decision';
  const secret=action.kind==='viktor' ? env.CQI_SLACK_VIKTOR_TOKEN : env.CQI_SLACK_ATL_TOKEN;
  const eventKey='slack:'+evt.channel+':'+evt.ts;
  const body={client_id:env.CQI_REVIEW_CLIENT_ID,channel_id:evt.channel,
    thread_ts:evt.thread_ts,user_id:evt.user,event_key:eventKey,text:action.command};
  try{
    const response=await env.CQI_VAULT.fetch(new Request('https://vault.internal'+destination,{
      method:'POST',headers:{...JSON_HEADERS,'X-CQI-Token':secret},
      body:JSON.stringify(body)
    }));
    let result=null;
    try{result=await response.json();}catch{/* Bad downstream response; never guess. */}
    if(!response.ok||!result||typeof result.status!=='string')
      return {handled:true,message:'CQI review could not verify that command. Nothing was published; check the review state.'};
    // A 2xx VAULT reply is not proof that THIS review step succeeded:
    // prevent cross-endpoint/malformed statuses from producing false approval
    // or publication confirmations in an existing Slack thread.
    const expectedStatuses=action.kind==='question'
      ? ['QUESTION_APPROVED','QUESTION_REJECTED']
      : action.kind==='viktor' ? ['DRAFT_RECORDED'] : ['APPROVED','REJECTED'];
    if(!expectedStatuses.includes(result.status))
      return {handled:true,message:'CQI review event received; publication was not confirmed.'};
    switch(result.status){
      case 'QUESTION_APPROVED':
        return {handled:true,message:'Question Approved recorded. Viktor may email the client and reply here when the client responds.'};
      case 'QUESTION_REJECTED':
        return {handled:true,message:'Question rejected by ATL. No answer will be requested.'};
      case 'DRAFT_RECORDED':
        return {handled:true,message:'Viktor answer saved as an unapproved draft. ATL must reply Answer Approved in this thread.'};
      case 'APPROVED':
        return {handled:true,message:'Answer Approved recorded by ATL. Verified knowledge is now reusable by CHUCK.'};
      case 'REJECTED':
        return {handled:true,message:'ATL rejected the draft. The answer remains unpublished; Viktor may revise it.'};
      default:
        return {handled:true,message:'CQI review event received; publication was not confirmed.'};
    }
  }catch{
    return {handled:true,message:'CQI review service is temporarily unavailable; no answer publication was confirmed.'};
  }
}

export {parseAction as parseCqiReviewAction};
