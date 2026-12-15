/**
 * Slack Lists transport for the LYNX campaign task projection.
 * No campaign writes, public routes, token persistence or automatic retries.
 * The caller must supply a verified, current, evidence-aware task snapshot,
 * a bot-owned private list bound to that employee, and durable delivery state.
 */
const api = "https://slack.com/api/";
const idPatterns = {
  list: /^F[A-Z0-9]{5,32}$/,
  row: /^Rec[A-Za-z0-9]{5,40}$/,
  column: /^Col[A-Za-z0-9]{2,40}$/,
  user: /^[UW][A-Z0-9]{8,16}$/
};
const methods = new Set([
  "auth.test", "slackLists.create", "slackLists.access.set",
  "slackLists.access.delete", "slackLists.items.create",
  "slackLists.items.update", "slackLists.items.list", "slackLists.items.info", "slackLists.items.delete", "chat.getPermalink", "files.info"
]);
export const CAMPAIGN_LIST_SCHEMA = Object.freeze([
  {key:"title",name:"Task",type:"text",is_primary_column:true},
  {key:"client",name:"Client",type:"text"},
  {key:"campaign",name:"Campaign",type:"text"},
  {key:"task_key",name:"LYNX task ID",type:"text"},
  {key:"state",name:"LYNX status",type:"text"},
  {key:"start_date",name:"Research start",type:"date"},
  {key:"task_card",name:"CHUCK card",type:"message"},
  {key:"lynx",name:"Open LYNX",type:"link"}
].map(Object.freeze));
const expectedTypes = {
  title:"text", client:"text", campaign:"text", task_key:"text",
  state:"text", start_date:"date", task_card:"message", lynx:"link",
  todo_completed:"todo_completed", todo_assignee:"todo_assignee", todo_due_date:"todo_due_date"
};
const states = new Set(["PENDING","IN_PROGRESS","BLOCKED","AWAITING_APPROVAL","COMPLETED"]);
const taskKey = /^[1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?:(?:TASK:(?:PLAN-0[12]|LIST-0[12]|CONTENT-0[12]|PREP-01|LAUNCH-01|REVIEW-0[12])|CYCLE:\d{4}:SHEET:\d{2}(?::VERIFY)?)$/;
export const validCampaignListTaskId=value=>typeof value==='string'&&value.length<=180&&taskKey.test(value);
export const campaignListEditable=env=>env?.CHUCK_CAMPAIGN_SLACK_EDITABLE==='true'&&env?.CHUCK_CAMPAIGN_SLACK_OWNER_ONLY_SHARING_CONFIRMED==='true';
// A global configuration flag is not proof of an individual List's sharing settings.
export function campaignListSharingVerified(file,listId,botUserId){
  return !!file&&file.id===listId&&typeof botUserId==='string'&&file.user===botUserId&&
    file.is_restricted_sharing_enabled===true&&file.is_public===false&&file.public_url_shared!==true&&
    file.is_deleted!==true&&file.is_archived!==true&&
    !['channels','groups','teams_shared_with','external_workspaces_with_read_access'].some(k=>Array.isArray(file[k])&&file[k].length>0)&&
    !(Number(file.private_external_workspaces_with_read_access_count)>0)&&!(Number(file.private_channels_with_file_access_count)>0);
}
export const missingCampaignRow=e=>e instanceof CampaignListApiError&&['record_not_found','record_deleted'].includes(e.code);
export const missingCampaignList=e=>e instanceof CampaignListApiError&&['list_not_found','file_deleted'].includes(e.code);
function requireId(value,type) {
  if(typeof value!=="string" || !idPatterns[type].test(value)) throw Error("Invalid Slack "+type+" ID");
  return value;
}
function text(value,max) {
  if(typeof value!=="string" || !value.trim() || value.length>max || /[\u0000-\u001f]/.test(value)) throw Error("Invalid campaign display value");
  return value;
}
function date(value) {
  if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Invalid due date");
  const parsed=new Date(value+"T00:00:00Z");
  if(!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==value) throw Error("Invalid due date");
  return value;
}
function safeLink(value,kind) {
  if(typeof value!=="string"||value.length>1500) throw Error("Invalid task link");
  const url=new URL(value);
  if(url.protocol!=="https:" || url.username || url.password || url.port) throw Error("Invalid task link");
  if(kind==="slack" && (!/^[a-z0-9-]+\.slack\.com$/.test(url.hostname) || !/^\/archives\/[CDG][A-Z0-9]+\/p\d+$/.test(url.pathname) || url.search || url.hash)) throw Error("Invalid Slack card permalink");
  if(kind==="lynx" && (url.hostname!=="lynx.injindiaops.workers.dev" || url.searchParams.has("token") || url.searchParams.has("otp"))) throw Error("Invalid LYNX link");
  return url.toString();
}
export class CampaignListApiError extends Error {
  constructor(method,code,retryAfter=null,uncertain=false) {
    super(method+" failed: "+code);
    this.name="CampaignListApiError";
    this.method=method;
    this.code=code;
    this.retryAfter=retryAfter;
    this.uncertain=uncertain;
  }
}
export function campaignListsClient(botToken,fetcher=(input,init)=>fetch(input,init)) {
  if(typeof botToken!=="string" || !botToken.trim()) throw Error("SLACK_BOT_TOKEN is missing");
  async function call(method,body={}) {
    if(!methods.has(method)) throw Error("Unsupported Slack Lists method");
    const readOnly=["auth.test","slackLists.items.list","slackLists.items.info","chat.getPermalink","files.info"].includes(method);
    const started=Date.now();
    const fail=(code,retryAfter=null,uncertain=!readOnly)=>{
      // Never record tokens, API bodies, list contents, or raw upstream errors.
      console.warn("campaign_lists_api_failure",{method,code,uncertain,elapsedMs:Date.now()-started,retryAfter});
      return new CampaignListApiError(method,code,retryAfter,uncertain);
    };
    let response;
    const signal=AbortSignal.timeout(30000);
    try {
      const get=method==="chat.getPermalink"||method==="files.info",form=method==="auth.test";
      response=await fetcher(api+method+(get?"?"+new URLSearchParams(body):""),{
        method:get?"GET":"POST",redirect:"manual",signal,
        headers:{Authorization:"Bearer "+botToken,...(get?{}:{"Content-Type":form?"application/x-www-form-urlencoded":"application/json"})},
        ...(get?{}:{body:form?new URLSearchParams(body):JSON.stringify(body)})
      });
    } catch(error) {
      const kind=error?.name==="TypeError"?"type_error":error?.name==="AbortError"?"aborted":"other";
      console.warn("campaign_lists_transport_failure",{method,kind});
      throw fail(signal.aborted?"timeout":"transport_error");
    }
    // Older Workers reject redirect:"error" before sending the request.
    // Never follow a redirect with bot credentials; reject the response explicitly.
    if(response.status>=300&&response.status<400) throw fail("unexpected_redirect");
    const retry=Number(response.headers.get("retry-after"));
    if(response.status===429) throw fail("ratelimited",retry>0?retry:null,false);
    let result;
    try { result=await response.json(); } catch {
      throw fail(signal.aborted?"timeout":"invalid_response");
    }
    if(!response.ok || result?.ok!==true) {
      const code=typeof result?.error==="string"&&/^[a-z_0-9]{1,80}$/.test(result.error)?result.error:"http_error";
      // Treat only explicit rejections as definitely not written. Unknown upstream
      // failures may have committed a create; never blindly duplicate it.
      if(code==="ratelimited")throw fail(code,retry>0?retry:60,false);
      const rejected=new Set(["invalid_arg_name","invalid_arguments","invalid_array_arg","invalid_auth","invalid_charset","invalid_form_data","invalid_post_type","missing_argument","missing_post_type","missing_scope","not_allowed_token_type","not_authed","no_permission","permission_denied","restricted_action","access_denied","list_not_found","record_not_found","record_deleted","user_not_found","channel_not_found","over_column_maximum","over_list_file_maximum","over_title_length_maximum"]);
      throw fail(code,null,!readOnly&&(response.status>=500||!rejected.has(code)));
    }
    console.info("campaign_lists_api_success",{method,elapsedMs:Date.now()-started});
    return {result,headers:response.headers};
  }
  return {
    // The scope header may be unavailable; absence is not proof of permission.
    async probe() {
      const {result,headers}=await call("auth.test");
      const header=headers.get("x-oauth-scopes");
      const scopes=new Set((header||"").split(",").map(s=>s.trim()));
      return {teamId:result.team_id||null,botId:result.bot_id||null,botUserId:result.user_id||null,
        listsRead:header===null?null:scopes.has("lists:read"),
        listsWrite:header===null?null:scopes.has("lists:write")};
    },
    // Provision separately from delivery. Never auto-repeat an uncertain create.
    async createPrivateList({pilot=false}={}) {
      const {result}=await call("slackLists.create",{
        name:pilot?"CHUCK Campaign Tasks - Private Test":"CHUCK Campaign Tasks",todo_mode:true,schema:CAMPAIGN_LIST_SCHEMA
      });
      const listId=requireId(result.list_id,"list");
      // Missing schema must be recovered by an operator; do not create another list.
      try {return {listId,columns:resolveCampaignListColumns(result.list_metadata?.schema)};}
      catch {return {listId,columns:null};}
    },
    async readListSchema(listId) {
      const {result}=await call("slackLists.items.list",{list_id:requireId(listId,"list"),limit:1,include_list:true});
      const list=result.list;
      if(!list||(list.id??list.list_id)!==listId)throw Error("Slack list schema unavailable");
      return resolveCampaignListColumns(list.list_metadata?.schema??list.schema);
    },
    async readListFile(listId) {
      const {result}=await call("files.info",{file:requireId(listId,"list")});
      if(result.file?.id!==listId)throw Error("Slack list metadata unavailable");
      return result.file;
    },
    async getPermalink(channel,ts) {
      if(!/^[CDG][A-Z0-9]{8,32}$/.test(channel)||!/^\d{9,13}\.\d{1,9}$/.test(ts)) throw Error("Invalid Slack message identity");
      const {result}=await call("chat.getPermalink",{channel,message_ts:ts});
      return safeLink(result.permalink,"slack");
    },
    async grantRead(listId,userId) {
      await call("slackLists.access.set",{list_id:requireId(listId,"list"),user_ids:[requireId(userId,"user")],access_level:"read"});
    },
    async grantWrite(listId,userId) {
      await call("slackLists.access.set",{list_id:requireId(listId,"list"),user_ids:[requireId(userId,"user")],access_level:"write"});
    },
    async revokeRead(listId,userId) {
      await call("slackLists.access.delete",{list_id:requireId(listId,"list"),user_ids:[requireId(userId,"user")]});
    },
    async readPage(listId,cursor,archived=false) {
      const {result}=await call("slackLists.items.list",{list_id:requireId(listId,"list"),limit:500,...(archived?{archived:true}:{}),...(cursor?{cursor}:{})});
      if(!Array.isArray(result.items)||result.items.some(row=>!idPatterns.row.test(row?.id||"")||(row.list_id!==undefined&&row.list_id!==listId)||!Array.isArray(row.fields))) throw Error("Incomplete Slack List read");
      return {items:result.items,cursor:result.response_metadata?.next_cursor||null};
    },
    async readItem(listId,rowId) {
      const {result}=await call("slackLists.items.info",{list_id:requireId(listId,"list"),id:requireId(rowId,"row")});
      const row=result.record??result.item;
      if(!row||row.id!==rowId||!Array.isArray(row.fields)||(row.list_id!==undefined&&row.list_id!==listId)||
        (result.record&&result.item&&result.record.id!==result.item.id))throw Error("Slack row readback unavailable");
      return row;
    },
    async deleteItem(listId,rowId) {
      try{await call("slackLists.items.delete",{list_id:requireId(listId,"list"),id:requireId(rowId,"row")});}
      catch(e){if(!missingCampaignRow(e))throw e;}
    },
    async createItem(listId,columns,snapshot) {
      const {result}=await call("slackLists.items.create",{list_id:requireId(listId,"list"),initial_fields:projectCampaignTaskCells(columns,snapshot)});
      return requireId(result.item?.id,"row");
    },
    async updateItem(listId,rowId,columns,snapshot) {
      const row_id=requireId(rowId,"row");
      await call("slackLists.items.update",{list_id:requireId(listId,"list"),cells:projectCampaignTaskCells(columns,snapshot).map(c=>({...c,row_id}))});
    }
  };
}
export function resolveCampaignListColumns(schema) {
  if(!Array.isArray(schema)) throw Error("Slack List schema unavailable");
  const columns={};
  for(const [key,type] of Object.entries(expectedTypes)) {
    const found=schema.filter(c=>c.key===key && c.type===type);
    if(found.length!==1) throw Error("Missing or ambiguous Slack column: "+key);
    columns[key]=requireId(found[0].id,"column");
  }
  if(new Set(Object.values(columns)).size!==Object.keys(expectedTypes).length) throw Error("Duplicate Slack column ID");
  return columns;
}
const richText=value=>[{type:"rich_text",elements:[{type:"rich_text_section",elements:[{type:"text",text:value}]}]}];
/**
 * Excludes simulations, closed campaigns, unverified recipients and
 * unauthorized research writes. COE rows are read-only canonical projections.
 * Authorization + validatedComplete must come from the canonical server
 * workflow, not a Slack checkbox or a client-supplied request.
 */
export function projectCampaignTaskCells(columns,s) {
  if(!s || s.authorized!==true || s.simulation!==false || s.activeClient!==true ||
    !["DRAFT","PLANNING","PROSPECTING","LIVE","IN_REVIEW"].includes(s.campaignStatus) ||
    !["PM","ATL","COE","COE_ATL","COE_TL"].includes(s.assigneeRole) ||
    !validCampaignListTaskId(s.taskId) || !states.has(s.status) ||
    typeof s.validatedComplete!=="boolean" ||
    (s.validatedComplete&&s.status!=="COMPLETED")) throw Error("Task is not an eligible canonical campaign projection");
  const verification=s.taskId.endsWith(':VERIFY');
  const research=s.taskId.endsWith(":TASK:LIST-01")||s.taskId.includes(":CYCLE:")&&!verification;
  if(verification&&(s.assigneeRole!=='ATL'||s.mode!=='LYNX_ONLY'))throw Error('Weekly verification requires an assigned ATL and native LYNX');
  if(research!==["COE","COE_ATL","COE_TL"].includes(s.assigneeRole)||research&&s.mode!=="LYNX_ONLY")throw Error("Research is a LYNX-only assigned responsibility");
  if(!Number.isSafeInteger(s.assigneeId)||s.assigneeId<=0 || s.assigneeId!==s.listOwnerId) throw Error("Task recipient mismatch");
  const user=requireId(s.slackUserId,"user");
  if(user!==s.listOwnerSlackId) throw Error("Slack recipient mismatch");
  const col=key=>requireId(columns?.[key],"column");
  if(new Set(Object.keys(expectedTypes).map(col)).size!==Object.keys(expectedTypes).length) throw Error("Duplicate Slack column ID");
  const t=(key,value)=>({column_id:col(key),rich_text:richText(value)});
  const state=s.statusLabel?text(s.statusLabel,160):s.validatedComplete?"Validated":s.status==="COMPLETED"?"Needs revalidation":s.status;
  return [
    t("title",text(s.title,300)),t("client",text(s.client,300)),t("campaign",text(s.campaign,300)),
    t("task_key",s.taskId),t("state",state),
    {column_id:col("todo_completed"),checkbox:s.validatedComplete},
    {column_id:col("todo_assignee"),user:[user]},
    {column_id:col("todo_due_date"),date:[date(s.dueDate)]},
    {column_id:col("start_date"),date:s.startDate?[date(s.startDate)]:[]},
    {column_id:col("task_card"),message:s.cardUrl?[safeLink(s.cardUrl,"slack")]:[]},
    {column_id:col("lynx"),link:[{original_url:safeLink(s.lynxUrl,"lynx"),display_as_url:false,display_name:"Open LYNX"}]}
  ];
}
/** Recover an existing row by immutable key, never silently choose duplicates.
 * Caller must obtain ALL pages of the employee list before attempting creation
 * and hold a durable single-writer claim for this list/task.
 */
export function findCampaignListItem(items,columns,taskId) {
  if(!Array.isArray(items)||!validCampaignListTaskId(taskId)) throw Error("Invalid reconciliation input");
  const key=requireId(columns?.task_key,"column");
  const matches=items.filter(row=>!row.parent_record_id&&Array.isArray(row.fields)&&row.fields.some(f=>f.column_id===key&&f.text===taskId));
  if(matches.length>1) throw Error("Duplicate campaign task in Slack List");
  return matches.length?requireId(matches[0].id,"row"):null;
}

/** Compare only system-managed cells. User comments, personal fields and
 * subtasks remain untouched. Slack returns message/link objects on reads. */
export function campaignListRowMatches(row,expected){
 if(!row||!Array.isArray(row.fields))return false;
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 return expected.every(cell=>{
  const f=row.fields.find(x=>x.column_id===cell.column_id);
  if(cell.rich_text)return f?.text===cell.rich_text[0].elements[0].elements[0].text;
  if(Object.hasOwn(cell,'checkbox'))return (f?.checkbox===true)===cell.checkbox;
  if(cell.user)return same(f?.user||[],cell.user);
  if(cell.date)return same(f?.date||[],cell.date);
  if(cell.message)return same((f?.message||[]).map(x=>typeof x==='string'?x:x.value),cell.message);
  if(cell.link)return same((f?.link||[]).map(x=>x.originalUrl??x.original_url),cell.link.map(x=>x.original_url));
  return false;
 });
}
