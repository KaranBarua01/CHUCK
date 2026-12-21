/** Aggregate-only COE reporting. No D1 writes, no raw contact identifiers in response. */
const TZ='America/Chicago';
const MAX_DAYS=93;
const TTL=600000;
const cache=new Map();
const text=v=>String(v??'').trim();
const norm=v=>text(v).toLowerCase();
const num=v=>Number.isFinite(Number(v))?Number(v):0;
const rows=async(db,sql,...params)=>(await db.prepare(sql).bind(...params).all()).results||[];
const dateFmt=new Intl.DateTimeFormat('en-US',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
const timeFmt=new Intl.DateTimeFormat('en-US',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function parts(fmt,d){return Object.fromEntries(fmt.formatToParts(d).map(x=>[x.type,x.value]));}
export function ctDay(value){const d=new Date(value);if(!Number.isFinite(+d))return '';const p=parts(dateFmt,d);return p.year+'-'+p.month+'-'+p.day;}
export function addDays(day,n){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function ctMidnight(day){const target=Date.parse(day+'T00:00:00Z');let t=target;for(let i=0;i<3;i++){const p=parts(timeFmt,new Date(t));const seen=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);t+=target-seen;}return new Date(t).toISOString();}
function validDay(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
export function validRange(start,end,now=Date.now()){return validDay(start)&&validDay(end)&&start<=end&&end<=ctDay(now)&&(+new Date(end)-+new Date(start))/86400000<MAX_DAYS;}
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>256||b.length>256)return false;let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}
/** COE analytics is a read-only Admin capability, independent of Insights scope.
 * Both Workers validate a live verified employee and either current COE team
 * membership or an unrevoked lynx.admin grant before every read/cache hit.
 * No admin grant, write privileges, or management-viewer entitlement is created. */
export async function canReadCoeDashboard(env,hash,now=Date.now()){
 if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash)||!env.CHUCK_DATA_DB?.prepare)return false;
 try{
  const match=await rows(env.CHUCK_DATA_DB,"SELECT 1 AS ok FROM lynx_otp_sessions s JOIN lynx_otp_identities i ON i.public_id=s.public_id JOIN org_people p ON p.member_id=i.slack_member_id JOIN user_registry u ON u.slack_member_id=i.slack_member_id WHERE s.token_hash=? AND s.revoked_ms IS NULL AND s.created_ms<=? AND s.idle_expires_ms>? AND s.absolute_expires_ms>? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 AND p.active=1 AND u.operational_active=1 AND u.user_id>0 AND p.role=u.primary_role_code AND p.team=u.operational_team AND p.role IN ('SDR','ATL','TL','COE','COE_ATL','COE_TL','APM','PM') AND ((p.team='COE' AND p.role IN ('COE','COE_ATL','COE_TL')) OR EXISTS (SELECT 1 FROM lynx_otp_access_grants a WHERE a.public_id=i.public_id AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL)) LIMIT 1",hash,now,now,now);
  return match.length===1&&match[0].ok===1;
 }catch{return false;}
}

const safeId=v=>Number.isSafeInteger(Number(v))&&Number(v)>0?Number(v):null;
const blank=()=>({sheets:0,contacts:0,newContacts:0,domains:0,newDomains:0,accountQbos:0});
const addBook=(o,w)=>{o.sheets++;o.contacts+=num(w.total_rows);o.newContacts+=num(w.new_contacts);};
const sort=(a,b)=>b.newContacts-a.newContacts||b.contacts-a.contacts||String(a.name).localeCompare(String(b.name));
const uniq=a=>[...new Set(a)];
const group=(a,key)=>{const m=new Map();for(const v of a){const k=key(v);if(!m.has(k))m.set(k,[]);m.get(k).push(v);}return m;};
function findClient(map,name){const ids=map.get(norm(name));return ids?.size===1?[...ids][0]:null;}
function campaign(name){const m=text(name).match(/_20\d{2}_[^_]+_\d+_?(.*?)(?:\.(?:csv|xlsx|xlsm))?$/i);return m?.[1]?.replace(/_/g,' ')||'Unspecified';}
export function aggregateCoe({books,domainRows,qbos,people,clients,aliases,shares,jobs,refresh,bridgeSync,assignments=[]},input){
 const {start,end,ownerId,clientId}=input;
 const byMember=new Map(people.map(p=>[text(p.slack_member_id),p]));
 const byClient=new Map(clients.map(c=>[safeId(c.client_id),text(c.display_name)||text(c.account_key)]));
 const byUser=new Map(people.map(p=>[safeId(p.user_id),p]));
 // Responsibility is dated: each day's account QBOs belong to the COE assigned on
 // that US Central day, so a former COE keeps past work and a moved account splits
 // by date. The earliest row per account opens backward because registry onboarding
 // post-dates the real start. ownerFor stays the CURRENT portfolio owner label.
 const assignmentByClient=new Map();
 for(const a of assignments){const cid=safeId(a.client_id),uid=safeId(a.user_id);if(!cid||!uid||!byUser.has(uid)||!byClient.has(cid))continue;const list=assignmentByClient.get(cid)||[];list.push({uid,f:a.effective_from_utc??null,t:a.effective_to_utc??null});assignmentByClient.set(cid,list);}
 for(const list of assignmentByClient.values()){list.sort((a,b)=>(a.f?Date.parse(a.f):-Infinity)-(b.f?Date.parse(b.f):-Infinity));list[0].f=null;}
 const unique=list=>{const ids=new Set(list.map(a=>a.uid));return ids.size===1?{user_id:[...ids][0]}:null;};
 const ownerFor=cid=>unique((assignmentByClient.get(cid)||[]).filter(a=>!a.t));
 const dayEnds=new Map(),dayEnd=day=>{if(!dayEnds.has(day))dayEnds.set(day,ctMidnight(addDays(day,1)));return dayEnds.get(day);};
 const ownerOn=(cid,day)=>{if(!day)return ownerFor(cid);const end=dayEnd(day);return unique((assignmentByClient.get(cid)||[]).filter(a=>(!a.f||a.f<end)&&(!a.t||a.t>=end)));};
 const names=new Map();for(const c of clients){for(const n of [c.account_key,c.display_name]){const k=norm(n);if(k){if(!names.has(k))names.set(k,new Set());names.get(k).add(safeId(c.client_id));}}}for(const a of aliases){for(const n of [a.source_alias,a.normalized_alias]){const k=norm(n);if(k){if(!names.has(k))names.set(k,new Set());names.get(k).add(safeId(a.client_id));}}}
 const mapped=books.filter(w=>{const day=ctDay(w.processed_at);return day&&day<=end;}).map(w=>({...w,day:ctDay(w.processed_at),ownerId:safeId(byMember.get(text(w.workbook_owner))?.user_id),ownerName:text(byMember.get(text(w.workbook_owner))?.display_name)||'Unmapped owner',clientId:safeId(w.client_id),name:text(w.workbook_name)}));
 const inPeriod=w=>w.day>=start&&w.day<=end;
 const selected=w=>(!ownerId||w.ownerId===ownerId)&&(!clientId||w.clientId===clientId);
 const current=mapped.filter(w=>inPeriod(w)&&selected(w));
 const totals=blank(), days=new Map(), members=new Map(), campaigns=new Map(), researchAccounts=new Map();
 // Each bucket independently deduplicates domains. Monthly totals are never
 // calculated by summing weekly distinct counts.
 const kinds=['daily','weekly','monthly'],trendMaps=Object.fromEntries(kinds.map(k=>[k,new Map()]));
 const bucketKey=(day,k)=>k==='daily'?day:k==='monthly'?day.slice(0,7)+'-01':addDays(day,-new Date(day+'T00:00:00Z').getUTCDay());
 const bucket=(day,k)=>trendMaps[k].get(bucketKey(day,k));
 for(let day=start;day<=end;day=addDays(day,1))for(const k of kinds){
  const key=bucketKey(day,k),m=trendMaps[k];
  if(!m.has(key))m.set(key,{start:day,end:day,...blank(),domainsSet:new Set(),clientsSet:new Set(),linkedWorkbooks:0});
  else m.get(key).end=day;
 }

 for(let d=start;d<=end;d=addDays(d,1))days.set(d,{day:d,...blank()});
 function member(w){const key=w.ownerId??'unmapped';if(!members.has(key))members.set(key,{id:w.ownerId,name:w.ownerName,...blank()});return members.get(key);}
 function camp(w){const label=campaign(w.name),key=String(w.clientId??'unmapped')+'|'+label;if(!campaigns.has(key))campaigns.set(key,{clientId:w.clientId,client:byClient.get(w.clientId)||'Unmapped client',campaign:label,...blank()});return campaigns.get(key);}
 function researchAccount(w){const id=w.clientId;if(!id||!byClient.has(id))return null;if(!researchAccounts.has(id))researchAccounts.set(id,{id,name:byClient.get(id),...blank()});return researchAccounts.get(id);}
 for(const w of current){addBook(totals,w);addBook(days.get(w.day),w);addBook(member(w),w);addBook(camp(w),w);const account=researchAccount(w);if(account)addBook(account,w);for(const k of kinds){const b=bucket(w.day,k);addBook(b,w);if(account){b.clientsSet.add(w.clientId);b.linkedWorkbooks++;}}}
 const byBook=group(mapped,w=>norm(w.name));
 const firstSeen=new Map(),prior=new Set(),domainByOwner=new Map(),domainByCamp=new Map(),domainByAccount=new Map(),allDomains=new Set();let ambiguousDomains=0;
 // Bridge rows contain new-contact insertions only. Workbook names are not IDs.
 // A name present in both periods or belonging to multiple owners is ambiguous.
 for(const d of domainRows){const v=norm(d.domain), candidates=byBook.get(norm(d.workbook_name))||[];if(v){for(const w of candidates){if(w.day<start)prior.add(v);if(!firstSeen.has(v)||w.day<firstSeen.get(v))firstSeen.set(v,w.day);}}}
 for(const d of domainRows){const v=norm(d.domain), candidates=byBook.get(norm(d.workbook_name))||[];if(!v||!candidates.some(w=>inPeriod(w)&&selected(w)))continue;
  const distinct=uniq(candidates.map(w=>[w.ownerId,w.clientId,w.day<start?'prior':'period'].join('|')));
  if(distinct.length!==1){ambiguousDomains++;continue;}
  const w=candidates.find(w=>inPeriod(w)&&selected(w));if(!w)continue;
  allDomains.add(v);
  // A repeated filename spanning buckets cannot be assigned to an exact bucket.
  for(const k of kinds){const keys=uniq(candidates.map(c=>bucketKey(c.day,k)));if(keys.length===1)bucket(w.day,k)?.domainsSet.add(v);}
  const a=member(w);if(!domainByOwner.has(a))domainByOwner.set(a,new Set());domainByOwner.get(a).add(v);
  const b=camp(w);if(!domainByCamp.has(b))domainByCamp.set(b,new Set());domainByCamp.get(b).add(v);
  const account=researchAccount(w);if(account){if(!domainByAccount.has(account))domainByAccount.set(account,new Set());domainByAccount.get(account).add(v);}
 }
 function applyDomain(o,s){o.domains=s.size;o.newDomains=[...s].filter(d=>!prior.has(d)).length;}
 applyDomain(totals,allDomains);for(const [o,s] of domainByOwner)applyDomain(o,s);for(const [o,s] of domainByCamp)applyDomain(o,s);for(const [o,s] of domainByAccount)applyDomain(o,s);
 // Only current, uniquely assigned accounts in the selected portfolio can
 // contribute QBO counts. Unresolved, unassigned and out-of-filter counts
 // are never returned, even in metadata or as a denominator.
 const accountRows=new Map();
 const ownerName=uid=>text(byUser.get(uid)?.display_name)||'Unmapped owner';
 for(const [cid] of assignmentByClient){
  if(clientId&&cid!==clientId)continue;
  const current=safeId(ownerFor(cid)?.user_id),held=new Set();
  for(let d=start;d<=end;d=addDays(d,1)){const uid=safeId(ownerOn(cid,d)?.user_id);if(uid)held.add(uid);}
  if(current&&(!ownerId||current===ownerId))member({ownerId:current,ownerName:ownerName(current)});
  else if(!(ownerId?held.has(ownerId):held.size))continue;
  const label=current??[...held].pop();
  accountRows.set(cid,{id:cid,name:byClient.get(cid),accountOwnerId:label,accountOwnerName:ownerName(label),accountQbos:0});
 }
 for(const q of qbos){
  if(q.day&&(q.day<start||q.day>end))continue;
  const cid=Object.hasOwn(q,'client_id')?safeId(q.client_id):findClient(names,q.account),account=accountRows.get(cid);
  if(!account)continue;
  const owner=safeId(ownerOn(cid,q.day)?.user_id);
  if(!owner||(ownerId&&owner!==ownerId))continue;
  const count=num(q.qbo_count);
  if(!Number.isSafeInteger(count)||count<0)continue;
  account.accountQbos+=count;
  totals.accountQbos+=count;
  if(q.day)for(const k of kinds){const b=bucket(q.day,k);if(b)b.accountQbos+=count;}
  member({ownerId:owner,ownerName:ownerName(owner)}).accountQbos+=count;
 }
 const bookId=new Map(mapped.map(w=>[text(w.workbook_id),w]));
 const matchShare=s=>{const w=bookId.get(text(s.workbook_id));return (!ownerId&&!clientId)||Boolean(w&&selected(w));};
 const within=d=>typeof d==='string'&&d.slice(0,10)>=start&&d.slice(0,10)<=end;
 const shareRows=shares.filter(matchShare),sdr=shareRows.filter(s=>within(s.sdr_shared_date)),client=shareRows.filter(s=>within(s.client_shared_date));
 const sdrDates=shareRows.filter(s=>s.sdr_shared_date).length;
 const knownDelivered=sdr.filter(s=>bookId.has(text(s.workbook_id)));
 const shareCounts={recordedSdrShares:sdrDates?sdr.length:null,recordedSdrContactRows:sdrDates?knownDelivered.reduce((n,s)=>n+num(bookId.get(text(s.workbook_id)).total_rows),0):null,unmatchedSdrShareRows:sdr.length-knownDelivered.length,recordedClientShares:client.length,trackingRecords:shareRows.length};
 const jobCounts={completed:0,failed:0,deferred:0,processing:0,reuseCompleted:0,reuseFailed:0};
 for(const j of jobs){if(j.day&&(j.day<start||j.day>end))continue;const status=norm(j.status),n=num(j.n);if(Object.hasOwn(jobCounts,status))jobCounts[status]+=n;if(j.command==='COE_REUSE'){if(status==='completed')jobCounts.reuseCompleted+=n;if(status==='failed')jobCounts.reuseFailed+=n;}}
 const periodBooks=mapped.filter(inPeriod);
 const accuracy={periodWorkbooks:periodBooks.length,periodWorkbooksWithVerifiedClient:periodBooks.filter(w=>w.clientId&&byClient.has(w.clientId)).length,periodWorkbooksWithKnownOwner:periodBooks.filter(w=>w.ownerId).length,selectedWorkbooks:current.length,selectedWorkbooksWithVerifiedClient:current.filter(w=>w.clientId&&byClient.has(w.clientId)).length,selectedWorkbooksWithKnownOwner:current.filter(w=>w.ownerId).length,historicalWorkbooks:mapped.length,historicalWorkbooksWithVerifiedClient:mapped.filter(w=>w.clientId).length,sdrTrackingRows:shareRows.length,sdrRowsWithShareDate:sdrDates};
 const options={researchers:people.filter(p=>p.operational_team==='COE'&&safeId(p.user_id)).map(p=>({id:safeId(p.user_id),name:text(p.display_name)})).sort((a,b)=>a.name.localeCompare(b.name)),clients:clients.filter(c=>safeId(c.client_id)).map(c=>({id:safeId(c.client_id),name:byClient.get(safeId(c.client_id))})).sort((a,b)=>a.name.localeCompare(b.name))};
 const researchOnly=({accountQbos,...rest})=>rest;
 const trends=Object.fromEntries(kinds.map(k=>[k,[...trendMaps[k].values()].map(({domainsSet,clientsSet,...b})=>({...b,domains:domainsSet.size,newDomains:[...domainsSet].filter(d=>firstSeen.get(d)>=b.start).length,accounts:clientsSet.size}))]));

 return {ok:true,schema:'CHUCK_COE_DASHBOARD/v2',qboScope:'assigned-accounts-only',readOnly:true,timeZone:TZ,start,end,accuracy,trends,generatedAtUtc:new Date().toISOString(),filters:{ownerId,clientId},totals:{...totals,existingContacts:Math.max(0,totals.contacts-totals.newContacts)},days:[...days.values()].map(researchOnly),members:[...members.values()].sort(sort),clients:[...accountRows.values()].sort((a,b)=>b.accountQbos-a.accountQbos||a.name.localeCompare(b.name)),campaigns:[...campaigns.values()].sort(sort).map(researchOnly),accountResearch:[...researchAccounts.values()].sort(sort).map(researchOnly),options,sharing:shareCounts,jobs:jobCounts,health:{lastQfrRefresh:refresh[0]?.completed_at||null,qfrStatus:refresh[0]?.status||null,lastBridgeSync:bridgeSync[0]?.updated_at||null,ambiguousDomainRows:ambiguousDomains,unmappedWorkbooks:current.filter(w=>!w.clientId||!w.ownerId).length},definitions:{qbos:'Approved meetings plus all non-meeting QBO records on currently active clients with exactly one current active COE assignment. Counts follow the selected client and COE owner; they measure account performance, not lead-source attribution.',domains:'Distinct bridge domains in selected completed workbook names; previously unseen means absent from earlier bridge records, not entire Master.',accountResearch:'Research is grouped by verified workbook client ID, filtered by recorded workbook owner. Account company domains are deduplicated within each client; the same domain may appear under different clients. New domains mean absent from earlier bridge records across clients. Counts are bridge-based and not full company inventories. QBOs separately follow current account assignment. Trends deduplicate each bucket separately; sums of domain or account counts across buckets are not period totals. Repeated workbook names spanning buckets are omitted from ambiguous domain buckets.',accuracy:'Research record coverage and reconciliation against D1, not an independently measured accuracy rate.',sharing:'Processed workbooks are not confirmed shares; no recorded SDR dates yields unavailable.',jobScope:'Date range only; jobs are not filtered by member or client.'}};

}
async function load(env,input){
 const main=env.CHUCK_DATA_DB,clean=env.COE_CLEANER_DB;
 const start=input.compareStart&&input.compareStart<input.start?input.compareStart:input.start;
 const end=input.compareEnd&&input.compareEnd>input.end?input.compareEnd:input.end;
 const from=ctMidnight(start),to=ctMidnight(addDays(end,1));
 const [books,domainRows,qbos,people,clients,shares,jobs,refresh,bridgeSync,assignments]=await Promise.all([
  rows(clean,"SELECT w.workbook_id,w.workbook_name,w.workbook_owner,w.processed_at,w.total_rows,w.new_contacts,l.client_id FROM coe_workbooks w LEFT JOIN coe_workbook_identity_links l USING(workbook_id) WHERE w.status='COMPLETED' AND w.processed_at IS NOT NULL AND w.processed_at<? ORDER BY w.processed_at",to),
  rows(clean,"SELECT workbook_name,lower(trim(company_domain_name)) domain FROM bridge_contacts WHERE length(trim(company_domain_name))>0 GROUP BY 1,2"),
  rows(main,"SELECT e.client_id,q.achievement_date day,COUNT(*) qbo_count FROM qbo_records q JOIN v_canonical_qbo_evidence e ON e.response_id=q.id WHERE q.achievement_date>=? AND q.achievement_date<=? AND q.qbo IN ('Meeting','NDA','RFQ') AND (q.record_type='NonMeeting' OR (q.record_type='Meeting' AND q.is_approved=1)) AND lower(trim(coalesce(q.account,'')))<>'test manufacturing' AND lower(trim(coalesce(q.company_name,'')))<>'test' AND NOT (coalesce(q.refresh_run_id,'')='CHUCK_SLACK' AND coalesce(q.workflow_source_channel_id,'')='C0CGFMA9E4E') GROUP BY e.client_id,q.achievement_date",start,end),
  rows(main,"SELECT user_id,slack_member_id,display_name,operational_team FROM user_registry"),
  rows(main,"SELECT client_id,account_key,display_name FROM client_registry"),
  rows(clean,"SELECT workbook_id,sdr_shared_date,client_shared_date FROM ops_sheet_tracking"),
  rows(clean,"SELECT command,status,created_at FROM coe_data_jobs WHERE created_at>=? AND created_at<?",from,to),
  rows(main,"SELECT completed_at,status FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1"),
  rows(clean,"SELECT updated_at FROM coe_bridge_master_sync_state WHERE state_key='bridge_to_coe_master' LIMIT 1"),
  rows(main,"SELECT a.client_id,a.user_id,a.evidence_status,a.effective_from_utc,a.effective_to_utc FROM v_client_team_assignment_rows a JOIN user_registry u USING(user_id) JOIN client_registry c USING(client_id) WHERE c.operational_active=1 AND a.responsibility='COE' AND (a.effective_to_utc IS NULL AND u.operational_team='COE' AND u.operational_active=1 OR a.effective_to_utc>=?)",from)
 ]);
 const source={books,domainRows,qbos,people,clients,aliases:[],shares,jobs:jobs.map(j=>({...j,n:1,day:ctDay(j.created_at)})),refresh,bridgeSync,assignments};
 const value=aggregateCoe(source,input);
 // Old LYNX gateways deliberately reject new QBO fields. Keep legacy response compatible.
 if(!input.executive){delete value.trends;return value;}
 if(input.compareStart)value.comparison=aggregateCoe(source,{...input,start:input.compareStart,end:input.compareEnd,compareStart:null,compareEnd:null});
 return value;
}
export async function serveCoeDashboard(request,env){
 if(!equal(request.headers.get('x-chuck-insights-token'),env.CHUCK_QBO_INSIGHTS_TOKEN))return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 try{
  if(Number(request.headers.get('content-length')||0)>512)return reply({ok:false,error:'Invalid request'},400);
  const raw=await request.text();if(raw.length>512)return reply({ok:false,error:'Invalid request'},400);
  const p=JSON.parse(raw);const now=Date.now();
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['sessionHash','start','end','ownerId','clientId','compareStart','compareEnd','executive'].includes(k))||typeof p.sessionHash!=='string'||!validRange(p.start,p.end,now)||(p.executive!==undefined&&p.executive!==true)||((p.compareStart!=null||p.compareEnd!=null)&&(p.executive!==true||!validRange(p.compareStart,p.compareEnd,now)))||[p.ownerId,p.clientId].some(v=>v!=null&&(!Number.isSafeInteger(v)||v<1)))return reply({ok:false,error:'Invalid request'},400);
  if(!await canReadCoeDashboard(env,p.sessionHash,now))return reply({ok:false,error:'Verified COE team or administrator access required'},403);
  if(!env.COE_CLEANER_DB?.prepare)return reply({ok:false,error:'COE analytics unavailable'},503);
  const input={start:p.start,end:p.end,ownerId:p.ownerId??null,clientId:p.clientId??null,compareStart:p.compareStart??null,compareEnd:p.compareEnd??null,executive:p.executive===true};
  const key=JSON.stringify(input),old=cache.get(key);
  if(old&&old.expires>now)return reply(old.value);
  const value=await load(env,input);
  if(cache.size>=24)cache.delete(cache.keys().next().value);
  cache.set(key,{expires:now+TTL,value});return reply(value);
 }catch{return reply({ok:false,error:'COE analytics unavailable'},503);}
}
