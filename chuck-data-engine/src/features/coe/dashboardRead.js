/** Aggregate-only COE reporting. No D1 writes, no raw contact identifiers in response. */
import {resolveInsightsIdentityScope} from '../management/qboInsightsAccess.js';
const OWNER='U0AVDCE4CNB';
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
async function ownerSession(env,hash,now){
 if(!/^[a-f0-9]{64}$/.test(hash)||!env.CHUCK_DATA_DB?.prepare)return false;
 const scope=await resolveInsightsIdentityScope(env,hash,now);
 if(scope?.role!=='admin')return false;
 const match=await rows(env.CHUCK_DATA_DB,"SELECT 1 ok FROM lynx_otp_sessions s JOIN lynx_otp_identities i ON i.public_id=s.public_id JOIN lynx_otp_access_grants a ON a.public_id=i.public_id JOIN lynx_admin_full_grants f ON f.public_id=i.public_id WHERE s.token_hash=? AND i.slack_member_id=? AND s.revoked_ms IS NULL AND s.created_ms<=? AND s.idle_expires_ms>? AND s.absolute_expires_ms>? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL AND f.revoked_at_utc IS NULL LIMIT 1",hash,OWNER,now,now,now);
 return match.length===1;
}
const safeId=v=>Number.isSafeInteger(Number(v))&&Number(v)>0?Number(v):null;
const blank=()=>({sheets:0,contacts:0,newContacts:0,domains:0,newDomains:0,traceableQbos:0,accountQbos:0,accountTracedQbos:0,accountUntracedQbos:0});
const addBook=(o,w)=>{o.sheets++;o.contacts+=num(w.total_rows);o.newContacts+=num(w.new_contacts);};
const sort=(a,b)=>b.newContacts-a.newContacts||b.contacts-a.contacts||String(a.name).localeCompare(String(b.name));
const uniq=a=>[...new Set(a)];
const group=(a,key)=>{const m=new Map();for(const v of a){const k=key(v);if(!m.has(k))m.set(k,[]);m.get(k).push(v);}return m;};
function findClient(map,name){const ids=map.get(norm(name));return ids?.size===1?[...ids][0]:null;}
function campaign(name){const m=text(name).match(/_20\d{2}_[^_]+_\d+_?(.*?)(?:\.(?:csv|xlsx|xlsm))?$/i);return m?.[1]?.replace(/_/g,' ')||'Unspecified';}
function contactsMap(list){const m=new Map();for(const row of list){const em=norm(row.email);if(!em)continue;const item=m.get(em)||{appearances:[],bridge:[]};if(row.appearances)item.appearances.push(norm(row.appearances));if(row.workbook_name)item.bridge.push(norm(row.workbook_name));m.set(em,item);}return m;}
export function aggregateCoe({books,domainRows,qbos,contacts,people,clients,aliases,shares,jobs,refresh,bridgeSync,assignments=[]},input){
 const {start,end,ownerId,clientId}=input;
 const byMember=new Map(people.map(p=>[text(p.slack_member_id),p]));
 const byClient=new Map(clients.map(c=>[safeId(c.client_id),text(c.display_name)||text(c.account_key)]));
 const byUser=new Map(people.map(p=>[safeId(p.user_id),p]));
 // This is current portfolio responsibility, NOT a historical sourcing claim.
 const assignmentByClient=new Map();
 for(const a of assignments){const cid=safeId(a.client_id),uid=safeId(a.user_id);if(!cid||!uid||!byUser.has(uid)||!byClient.has(cid))continue;const list=assignmentByClient.get(cid)||new Map();list.set(uid,a);assignmentByClient.set(cid,list);}
 const ownerFor=cid=>{const a=assignmentByClient.get(cid);return a?.size===1?[...a.values()][0]:null;};
 const names=new Map();for(const c of clients){for(const n of [c.account_key,c.display_name]){const k=norm(n);if(k){if(!names.has(k))names.set(k,new Set());names.get(k).add(safeId(c.client_id));}}}for(const a of aliases){for(const n of [a.source_alias,a.normalized_alias]){const k=norm(n);if(k){if(!names.has(k))names.set(k,new Set());names.get(k).add(safeId(a.client_id));}}}
 const mapped=books.map(w=>({...w,day:ctDay(w.processed_at),ownerId:safeId(byMember.get(text(w.workbook_owner))?.user_id),ownerName:text(byMember.get(text(w.workbook_owner))?.display_name)||'Unmapped owner',clientId:safeId(w.client_id),name:text(w.workbook_name)}));
 const inPeriod=w=>w.day>=start&&w.day<=end;
 const selected=w=>(!ownerId||w.ownerId===ownerId)&&(!clientId||w.clientId===clientId);
 const current=mapped.filter(w=>inPeriod(w)&&selected(w));
 const totals=blank(), days=new Map(), members=new Map(), campaigns=new Map();
 for(let d=start;d<=end;d=addDays(d,1))days.set(d,{day:d,...blank(),qbos:0});
 function member(w){const key=w.ownerId??'unmapped';if(!members.has(key))members.set(key,{id:w.ownerId,name:w.ownerName,...blank()});return members.get(key);}
 function camp(w){const label=campaign(w.name),key=String(w.clientId??'unmapped')+'|'+label;if(!campaigns.has(key))campaigns.set(key,{clientId:w.clientId,client:byClient.get(w.clientId)||'Unmapped client',campaign:label,...blank()});return campaigns.get(key);}
 for(const w of current){addBook(totals,w);addBook(days.get(w.day),w);addBook(member(w),w);addBook(camp(w),w);}
 const byBook=group(mapped,w=>norm(w.name));
 const prior=new Set(),domainByOwner=new Map(),domainByCamp=new Map(),allDomains=new Set();let ambiguousDomains=0;
 // Bridge rows contain new-contact insertions only. Workbook names are not IDs.
 // A name present in both periods or belonging to multiple owners is ambiguous.
 for(const d of domainRows){const v=norm(d.domain), candidates=byBook.get(norm(d.workbook_name))||[];if(v&&candidates.some(w=>w.day<start))prior.add(v);}
 for(const d of domainRows){const v=norm(d.domain), candidates=byBook.get(norm(d.workbook_name))||[];if(!v||!candidates.some(w=>inPeriod(w)&&selected(w)))continue;
  const distinct=uniq(candidates.map(w=>[w.ownerId,w.clientId,w.day<start?'prior':'period'].join('|')));
  if(distinct.length!==1){ambiguousDomains++;continue;}
  const w=candidates.find(w=>inPeriod(w)&&selected(w));if(!w)continue;
  allDomains.add(v);
  const a=member(w);if(!domainByOwner.has(a))domainByOwner.set(a,new Set());domainByOwner.get(a).add(v);
  const b=camp(w);if(!domainByCamp.has(b))domainByCamp.set(b,new Set());domainByCamp.get(b).add(v);
 }
 function applyDomain(o,s){o.domains=s.size;o.newDomains=[...s].filter(d=>!prior.has(d)).length;}
 applyDomain(totals,allDomains);for(const [o,s] of domainByOwner)applyDomain(o,s);for(const [o,s] of domainByCamp)applyDomain(o,s);
 const cMap=contactsMap(contacts),accountRows=new Map(),bookByClient=group(mapped,w=>w.clientId);
 let totalQbos=0,meetings=0,ndas=0,rfqs=0,other=0,overlap=0,ambiguousQbos=0,unmappedQbos=0,currentMatches=0,allTracedQbos=0,allAssignedQbos=0,allAssignedTracedQbos=0,unassignedQbos=0,multipleAssignedQbos=0,currentSourceOnlyQbos=0,otherAssignmentEvidenceQbos=0,traceOwnerDiffersQbos=0;
 for(const q of qbos){
  const cid=findClient(names,q.account);if(clientId&&cid!==clientId)continue;
  totalQbos++;if(days.has(q.achievement_date))days.get(q.achievement_date).qbos++;
  const type=norm(q.qbo);if(type==='meeting')meetings++;else if(type==='nda')ndas++;else if(type==='rfq')rfqs++;else other++;
  const assigned=ownerFor(cid),assignedId=safeId(assigned?.user_id);
  const assignedName=assignedId?text(byUser.get(assignedId)?.display_name)||'Unmapped owner':null;
  const status=assignedId?'assigned':(assignmentByClient.get(cid)?.size||0)>1?'ambiguous':'unassigned';
  const k=cid??'unmapped:'+norm(q.account);if(!accountRows.has(k))accountRows.set(k,{id:cid,name:byClient.get(cid)||text(q.account)||'Unknown account',qbos:0,traceableQbos:0,accountOwnerId:assignedId,accountOwnerName:assignedName,assignmentStatus:status,accountQbos:0,accountTracedQbos:0,accountUntracedQbos:0});const account=accountRows.get(k);account.qbos++;
  if(!cid)unmappedQbos++;
  const contact=cMap.get(norm(q.prospect_email));if(contact)overlap++;
  const hits=contact&&cid?(bookByClient.get(cid)||[]).filter(w=>w.ownerId&&w.day<=q.achievement_date&&(contact.bridge.includes(norm(w.name))||contact.appearances.some(s=>s.includes(norm(w.name))))):[];
  const owners=uniq(hits.map(w=>w.ownerId)),traced=owners.length===1;
  if(traced)allTracedQbos++;if(owners.length>1)ambiguousQbos++;
  if(assignedId){
   allAssignedQbos++;if(traced){allAssignedTracedQbos++;if(owners[0]!==assignedId)traceOwnerDiffersQbos++;}
   if(assigned.evidence_status==='CURRENT_SOURCE_ONLY')currentSourceOnlyQbos++;else otherAssignmentEvidenceQbos++;
   const field=traced?'accountTracedQbos':'accountUntracedQbos';
   account.accountQbos++;account[field]++;
   if(!ownerId||ownerId===assignedId){
    const m=member({ownerId:assignedId,ownerName:assignedName});
    totals.accountQbos++;totals[field]++;m.accountQbos++;m[field]++;
    const d=days.get(q.achievement_date);if(d){d.accountQbos++;d[field]++;}
   }
  }else if(status==='ambiguous')multipleAssignedQbos++;else unassignedQbos++;
  if(!traced)continue;
  const w=hits.sort((a,b)=>b.day.localeCompare(a.day))[0];if(ownerId&&w.ownerId!==ownerId)continue;
  totals.traceableQbos++;member(w).traceableQbos++;account.traceableQbos++;if(days.has(q.achievement_date))days.get(q.achievement_date).traceableQbos++;
  if(hits.some(h=>inPeriod(h)&&selected(h)))currentMatches++;
  // Campaign credit is conservative: only when the matching workbook is unique.
  if(hits.length===1&&inPeriod(w)&&selected(w))camp(w).traceableQbos++;
 }
 const bookId=new Map(mapped.map(w=>[text(w.workbook_id),w]));
 const matchShare=s=>{const w=bookId.get(text(s.workbook_id));return (!ownerId&&!clientId)||Boolean(w&&selected(w));};
 const within=d=>typeof d==='string'&&d.slice(0,10)>=start&&d.slice(0,10)<=end;
 const shareRows=shares.filter(matchShare),sdr=shareRows.filter(s=>within(s.sdr_shared_date)),client=shareRows.filter(s=>within(s.client_shared_date));
 const sdrDates=shareRows.filter(s=>s.sdr_shared_date).length;
 const knownDelivered=sdr.filter(s=>bookId.has(text(s.workbook_id)));
 const shareCounts={recordedSdrShares:sdrDates?sdr.length:null,recordedSdrContactRows:sdrDates?knownDelivered.reduce((n,s)=>n+num(bookId.get(text(s.workbook_id)).total_rows),0):null,unmatchedSdrShareRows:sdr.length-knownDelivered.length,recordedClientShares:client.length,trackingRecords:shareRows.length};
 const jobCounts={completed:0,failed:0,deferred:0,processing:0,reuseCompleted:0,reuseFailed:0};
 for(const j of jobs){const status=norm(j.status),n=num(j.n);if(Object.hasOwn(jobCounts,status))jobCounts[status]+=n;if(j.command==='COE_REUSE'){if(status==='completed')jobCounts.reuseCompleted+=n;if(status==='failed')jobCounts.reuseFailed+=n;}}
 const attribution={allAssignedQbos,allAssignedTracedQbos,allAssignedUntracedQbos:allAssignedQbos-allAssignedTracedQbos,allTracedQbos,allUntracedQbos:totalQbos-allTracedQbos,unassignedQbos,multipleAssignedQbos,currentSourceOnlyQbos,otherAssignmentEvidenceQbos,traceOwnerDiffersQbos,selectedAccountQbos:totals.accountQbos,selectedAccountTracedQbos:totals.accountTracedQbos,selectedAccountUntracedQbos:totals.accountUntracedQbos};
 const accuracy={eligibleQbos:totalQbos,matchedEmailQbos:overlap,accountAssignedQbos:allAssignedQbos,strictWorkbookTraceQbos:allTracedQbos,selectedWorkbooks:current.length,selectedWorkbooksWithVerifiedClient:current.filter(w=>w.clientId).length,selectedWorkbooksWithKnownOwner:current.filter(w=>w.ownerId).length,historicalWorkbooks:mapped.length,historicalWorkbooksWithVerifiedClient:mapped.filter(w=>w.clientId).length,sdrTrackingRows:shareRows.length,sdrRowsWithShareDate:sdrDates};
 const options={researchers:people.filter(p=>p.operational_team==='COE'&&safeId(p.user_id)).map(p=>({id:safeId(p.user_id),name:text(p.display_name)})).sort((a,b)=>a.name.localeCompare(b.name)),clients:clients.filter(c=>safeId(c.client_id)).map(c=>({id:safeId(c.client_id),name:byClient.get(safeId(c.client_id))})).sort((a,b)=>a.name.localeCompare(b.name))};
 return {ok:true,schema:'CHUCK_COE_DASHBOARD/v1',readOnly:true,timeZone:TZ,start,end,attribution,accuracy,generatedAtUtc:new Date().toISOString(),filters:{ownerId,clientId},totals:{...totals,existingContacts:Math.max(0,totals.contacts-totals.newContacts),totalQbos,meetings,ndas,rfqs,otherQbos:other,coeEmailOverlap:overlap,currentWorkbookMatches:currentMatches},days:[...days.values()],members:[...members.values()].sort(sort),clients:[...accountRows.values()].sort((a,b)=>b.qbos-a.qbos||a.name.localeCompare(b.name)),campaigns:[...campaigns.values()].sort(sort),options,sharing:shareCounts,jobs:jobCounts,health:{lastQfrRefresh:refresh[0]?.completed_at||null,qfrStatus:refresh[0]?.status||null,lastBridgeSync:bridgeSync[0]?.updated_at||null,latestQboDay:qbos.reduce((a,q)=>q.achievement_date>a?q.achievement_date:a,'')||null,ambiguousQbos,unmappedQbos,ambiguousDomainRows:ambiguousDomains,unmappedWorkbooks:current.filter(w=>!w.clientId||!w.ownerId).length},definitions:{qbos:'Approved meetings plus all non-meeting QBO records; company-wide, client/date filtered only.',domains:'Distinct bridge domains in selected completed workbook names; previously unseen means absent from earlier bridge records, not entire Master.',attribution:'Exact normalized prospect email and recorded same-client workbook identity by QBO day. Multiple owners excluded; associations, not proven sourcing.',accountAttribution:'QBOs on accounts with exactly one current active COE assignment. Traced and untraced are disjoint within the assigned total. Current assignment is portfolio performance, not proof of original sourcing or historical ownership. Original research links remain separate.',accuracy:'Coverage and reconciliation against D1 records, not an independently measured accuracy rate. Historical client links and SDR delivery dates can be missing.',sharing:'Processed workbooks are not confirmed shares; no recorded SDR dates yields unavailable.',jobScope:'Date range only; jobs are not filtered by member or client.'}};
}
async function load(env,input){
 const main=env.CHUCK_DATA_DB,clean=env.COE_CLEANER_DB;
 const from=ctMidnight(input.start),to=ctMidnight(addDays(input.end,1));
 const [books,domainRows,qbos,people,clients,aliases,shares,jobs,refresh,bridgeSync,assignments]=await Promise.all([
  rows(clean,"SELECT w.workbook_id,w.workbook_name,w.workbook_owner,w.processed_at,w.total_rows,w.new_contacts,l.client_id FROM coe_workbooks w LEFT JOIN coe_workbook_identity_links l USING(workbook_id) WHERE w.status='COMPLETED' AND w.processed_at IS NOT NULL AND w.processed_at<? ORDER BY w.processed_at",to),
  rows(clean,"SELECT workbook_name,lower(trim(company_domain_name)) domain FROM bridge_contacts WHERE length(trim(company_domain_name))>0 GROUP BY 1,2"),
  rows(main,"SELECT record_type,id,account,prospect_email,qbo,achievement_date FROM qbo_records WHERE achievement_date>=? AND achievement_date<=? AND (record_type='NonMeeting' OR (record_type='Meeting' AND is_approved=1)) ORDER BY achievement_date,id",input.start,input.end),
  rows(main,"SELECT user_id,slack_member_id,display_name,operational_team FROM user_registry"),
  rows(main,"SELECT client_id,account_key,display_name FROM client_registry"),
  rows(main,"SELECT client_id,source_alias,normalized_alias FROM client_verified_aliases"),
  rows(clean,"SELECT workbook_id,sdr_shared_date,client_shared_date FROM ops_sheet_tracking"),
  rows(clean,"SELECT command,status,count(*) n FROM coe_data_jobs WHERE created_at>=? AND created_at<? GROUP BY 1,2",from,to),
  rows(main,"SELECT completed_at,status FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1"),
  rows(clean,"SELECT updated_at FROM coe_bridge_master_sync_state WHERE state_key='bridge_to_coe_master' LIMIT 1"),
  rows(main,"SELECT a.client_id,a.user_id,a.evidence_status FROM client_team_assignments a JOIN user_registry u USING(user_id) WHERE a.responsibility='COE' AND a.effective_to_utc IS NULL AND u.operational_team='COE' AND u.operational_active=1")
 ]);
 const emails=uniq(qbos.map(q=>norm(q.prospect_email)).filter(Boolean));const contacts=[];
 for(let i=0;i<emails.length;i+=80){const a=emails.slice(i,i+80),ph=a.map(()=>'?').join(',');const [m,b]=await Promise.all([rows(main,"SELECT lower(trim(email_id)) email,appearances FROM COE_MASTER WHERE lower(trim(email_id)) IN ("+ph+")",...a),rows(clean,"SELECT lower(trim(email_id)) email,workbook_name FROM bridge_contacts WHERE lower(trim(email_id)) IN ("+ph+")",...a)]);contacts.push(...m,...b);}
 return aggregateCoe({books,domainRows,qbos,contacts,people,clients,aliases,shares,jobs,refresh,bridgeSync,assignments},input);
}
export async function serveCoeDashboard(request,env){
 if(!equal(request.headers.get('x-chuck-insights-token'),env.CHUCK_QBO_INSIGHTS_TOKEN))return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 try{
  if(Number(request.headers.get('content-length')||0)>512)return reply({ok:false,error:'Invalid request'},400);
  const raw=await request.text();if(raw.length>512)return reply({ok:false,error:'Invalid request'},400);
  const p=JSON.parse(raw);const now=Date.now();
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['sessionHash','start','end','ownerId','clientId'].includes(k))||typeof p.sessionHash!=='string'||!validRange(p.start,p.end,now)||[p.ownerId,p.clientId].some(v=>v!=null&&(!Number.isSafeInteger(v)||v<1)))return reply({ok:false,error:'Invalid request'},400);
  if(!await ownerSession(env,p.sessionHash,now))return reply({ok:false,error:'Verified owner access required'},403);
  if(!env.COE_CLEANER_DB?.prepare)return reply({ok:false,error:'COE analytics unavailable'},503);
  const input={start:p.start,end:p.end,ownerId:p.ownerId??null,clientId:p.clientId??null};
  const key=JSON.stringify(input),old=cache.get(key);
  if(old&&old.expires>now)return reply(old.value);
  const value=await load(env,input);
  if(cache.size>=24)cache.delete(cache.keys().next().value);
  cache.set(key,{expires:now+TTL,value});return reply(value);
 }catch{return reply({ok:false,error:'COE analytics unavailable'},503);}
}
