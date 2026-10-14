// CQI-02-VAULT Slack review relay for existing CHUCK Automation ingress.
// Called ONLY after Slack's signing-secret verification in app.js and the
// ordinary durable event de-duplication in the main Slack router.
// There is NO standalone public CQI webhook, new Worker, or UI dependency.
const JSON_HEADERS={'content-type':'application/json; charset=utf-8'};

function parseAction(text,botId){
  if(typeof text!=='string'||!botId)return null;
  const prefix='<@'+botId+'>';
  const trimmed=text.trim();
  if(!trimmed.startsWith(prefix))return null;
  const command=trimmed.slice(prefix.length).trim();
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
     evt.subtype||!evt.user||!evt.channel||!evt.thread_ts||!evt.ts||
     evt.ts===evt.thread_ts)return {handled:false};
  if(evt.channel!==env.CQI_REVIEW_CHANNEL_ID)return {handled:false};
  const botId=env.CQI_CHUCK_BOT_USER_ID||env.CHUCK_SLACK_BOT_USER_ID;
  const action=parseAction(evt.text,botId);
  if(!action)return {handled:false};

  // Slack actor and thread IDs come from an HMAC-verified event, NEVER the text.
  const isATL=evt.user===env.CQI_ATL_USER_ID;
  const isViktor=evt.user===env.CQI_VIKTOR_USER_ID;
  if((action.kind==='viktor'&&!isViktor)||
     (action.kind!=='viktor'&&!isATL))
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
