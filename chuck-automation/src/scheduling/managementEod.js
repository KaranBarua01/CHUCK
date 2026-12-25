// Management EOD: one bounded canonical snapshot, one eligibility policy.
// All period summaries and the daily thread are derived from identical rows.
const SEP='━━━━━━━━━━━━━━━━━━';
const clean=x=>String(x??'').trim();
const safe=x=>(clean(x)||'Unresolved').replace(/[\r\n\t|]+/g,' ')
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/[*_~\x60]/g,'');
const dateAt=key=>new Date(key+'T12:00:00Z');
const dateKey=d=>d.toISOString().slice(0,10);
const addDays=(key,n)=>{const d=dateAt(key);d.setUTCDate(d.getUTCDate()+n);return dateKey(d);};
const dateLabel=(key,options)=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',...options}).format(dateAt(key));
export function managementPeriods(key){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(key)||!Number.isFinite(+dateAt(key))||dateKey(dateAt(key))!==key)throw new Error('Invalid management CT date');
  const monthStart=key.slice(0,7)+'-01';
  const weekStart=addDays(key,-dateAt(key).getUTCDay());
  const weekEnd=addDays(weekStart,6);
  // Runs covering a Saturday or Sunday CT are skipped (Karan, 26 Dec 2026), so
  // Monday's daily section rolls up Sat + Sun + Mon. Saturday belongs to the
  // previous Sunday-Saturday week (and possibly the previous month), so
  // Monday also reports those periods' final totals.
  const monday=dateAt(key).getUTCDay()===1;
  const rollupStart=monday?addDays(key,-2):key;
  const previousWeekStart=monday?addDays(weekStart,-7):null;
  const previousMonthStart=monday&&rollupStart<monthStart?rollupStart.slice(0,7)+'-01':null;
  const first=[monthStart,weekStart,rollupStart,previousWeekStart,previousMonthStart].filter(Boolean).sort()[0];
  const sameMonth=weekStart.slice(0,7)===weekEnd.slice(0,7);
  const weekLabel=(sameMonth?dateLabel(weekStart,{day:'numeric'}):dateLabel(weekStart,{day:'numeric',month:'short',...(weekStart.slice(0,4)!==weekEnd.slice(0,4)?{year:'numeric'}:{})}))+'–'+dateLabel(weekEnd,{day:'numeric',month:'short',...(weekStart.slice(0,4)!==weekEnd.slice(0,4)?{year:'numeric'}:{})});
  return {first,monthStart,weekStart,weekEnd,weekLabel,rollupStart,previousWeekStart,previousMonthStart};
}
const span=(from,to)=>from===to?dateLabel(to,{weekday:'short',day:'numeric',month:'short'}):
  dateLabel(from,{weekday:'short',day:'numeric'})+' – '+dateLabel(to,{weekday:'short',day:'numeric',month:'short'});
function ranking(data,type){
  const counts=new Map();
  for(const row of data){
    const name=clean(row[type+'_name']);
    const id=clean(row[type+'_user_id']);
    const key=id&&name?'id:'+id:'unresolved';
    const item=counts.get(key)||{key,name:key==='unresolved'?'Unresolved':name,n:0};
    item.n++;
    counts.set(key,item);
  }
  const all=[...counts.values()].sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name)||a.key.localeCompare(b.key));
  return {named:all.filter(x=>x.key!=='unresolved'),unresolved:counts.get('unresolved')?.n||0};
}
const names=items=>items.map(x=>safe(x.name)+' ('+x.n+')').join(' | ')||'None';
function crew(rank){
  const items=[...rank.named,...(rank.unresolved?[{name:'Unresolved',n:rank.unresolved}]:[])];
  if(!items.length)return 'None';
  const lines=[];
  for(let i=0;i<items.length;i+=3)lines.push(names(items.slice(i,i+3)));
  return lines.join('\n');
}
function section(title,data,daily){
  const total=data.length;
  const count=(key,value)=>data.filter(x=>x[key]===value).length;
  const pct=n=>total?(100*n/total).toFixed(1)+'%':'0.0%';
  const other=count('source','Other')+data.filter(x=>!['Call','Email','Other'].includes(x.source)).length;
  const sdr=ranking(data,'sdr'),coe=ranking(data,'coe');
  const lines=['*'+title+'*','', '*Total QBOs — '+total+'*','',
    'Meetings ('+count('qbo','Meeting')+') | NDA ('+count('qbo','NDA')+') | RFQ ('+count('qbo','RFQ')+')',
    'Call ('+pct(count('source','Call'))+') | Email ('+pct(count('source','Email'))+')'+(other?' | Other ('+pct(other)+')':''),''];
  if(daily){
    lines.push('*SDR Crew — '+total+'*',crew(sdr),'','*COE Crew — '+total+'*',crew(coe));
  }else{
    lines.push('*Top SDR:* '+names(sdr.named.slice(0,3)),'','*Top COE:* '+names(coe.named.slice(0,3)));
    if(sdr.unresolved||coe.unresolved)lines.push('_Unresolved mappings: SDR ('+sdr.unresolved+') | COE ('+coe.unresolved+')_');
  }
  return lines.join('\n');
}
export function formatManagementEod(data,key){
  const periods=managementPeriods(key);
  const ids=new Set();
  for(const row of data){
    if(!clean(row.id)||ids.has(String(row.id)))throw new Error('Management EOD source must have one row per QBO ID');
    ids.add(String(row.id));
    if(row.booked_date<periods.first||row.booked_date>key)throw new Error('Management EOD source outside requested date range');
  }
  const monthly=data.filter(r=>r.booked_date>=periods.monthStart);
  const weekly=data.filter(r=>r.booked_date>=periods.weekStart);
  const rollup=periods.rollupStart!==key;
  const daily=data.filter(r=>r.booked_date>=periods.rollupStart&&r.booked_date<=key);
  const previousWeek=periods.previousWeekStart?data.filter(r=>r.booked_date>=periods.previousWeekStart&&r.booked_date<periods.weekStart):null;
  const previousMonth=periods.previousMonthStart?data.filter(r=>r.booked_date>=periods.previousMonthStart&&r.booked_date<periods.monthStart):null;
  const saturday=rollup?data.filter(r=>r.booked_date===periods.rollupStart).length:0;
  const monthBlock=section('📊 MONTHLY PERFORMANCE | '+dateLabel(key,{month:'long'}).toUpperCase(),monthly,false)+
    (previousMonth?'\n\n_Previous month final ('+dateLabel(periods.previousMonthStart,{month:'long'})+'): '+previousMonth.length+' QBOs._':'');
  const weekBlock=section('📈 WEEKLY PERFORMANCE | '+periods.weekLabel.toUpperCase(),weekly,false)+
    (previousWeek?'\n\n_Previous week final ('+span(periods.previousWeekStart,addDays(periods.weekStart,-1))+'): '+previousWeek.length+
      ' QBOs, including Saturday ('+saturday+'), which is in the weekend roll-up below._':'');
  const dailyTitle=rollup?'⚡ DAILY PERFORMANCE | WEEKEND ROLL-UP '+span(periods.rollupStart,key).toUpperCase():
    '⚡ DAILY PERFORMANCE | '+dateLabel(key,{day:'numeric',month:'short'}).toUpperCase();
  const message=['*CHUCK | MANAGEMENT EOD*',dateLabel(key,{day:'numeric',month:'long',year:'numeric'})+' (CT)'+
    (rollup?'\n_Weekend reports are skipped; this report includes Saturday and Sunday._':''),'',SEP,'',
    monthBlock,'',SEP,'',weekBlock,'',SEP,'',section(dailyTitle,daily,true),'',SEP,'',
    '_Individual QBO details in thread. Attribution uses recorded SDR evidence or current directory matches; COE uses current assignment._'
  ].join('\n');
  const heading='*QBOs GENERATED — '+(rollup?span(periods.rollupStart,key).toUpperCase()+' '+key.slice(0,4):
    dateLabel(key,{day:'numeric',month:'long',year:'numeric'}).toUpperCase())+' (CT)*';
  const details=daily.map((r,i)=>(i+1)+'. ['+safe(r.id)+'] *'+safe(r.qbo)+' | '+safe(r.account)+' &lt;&gt; '+safe(r.company_name)+'*\n'+
    (rollup?'Booked: '+dateLabel(r.booked_date,{weekday:'short',day:'numeric',month:'short'})+' | ':'')+'Via: '+safe(r.source)+' | SDR: '+safe(r.sdr_name)+' | COE: '+safe(r.coe_name));
  const footer='*Total: '+daily.length+' QBOs | '+daily.filter(x=>x.qbo==='Meeting').length+' Meetings | '+daily.filter(x=>x.qbo==='NDA').length+' NDAs | '+daily.filter(x=>x.qbo==='RFQ').length+' RFQs*';
  const replies=[];
  let current=heading;
  if(!details.length)current+='\n\nNo eligible QBOs on '+(rollup?'these CT dates.':'this CT date.');
  // Slack recommends bounded text; keep record lines intact, no truncation.
  for(const line of details){
    if(current.length+line.length+footer.length+4>3800&&current!==heading){
      replies.push(current);current='*QBO DETAILS — CONTINUED*';
    }
    current+='\n\n'+line;
  }
  if(current.length+footer.length+2>3800){replies.push(current);current='*QBO DETAILS — TOTAL*';}
  replies.push(current+'\n\n'+footer);
  return {message,replies,totals:{monthly:monthly.length,weekly:weekly.length,daily:daily.length}};
}
export async function buildManagementEod(db,key){
  const {first}=managementPeriods(key);
  const result=await db.prepare('SELECT id,booked_date,qbo,source,account,company_name,sdr_user_id,sdr_name,coe_user_id,coe_name FROM v_qbo_eligible_production v WHERE booked_date BETWEEN ? AND ? AND (v.qbo IN (\'NDA\',\'RFQ\') OR EXISTS (SELECT 1 FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=v.id AND lower(trim(coalesce(q.approved,\'\')))=\'yes\' AND q.is_approved=1 AND a.approval_status=\'APPROVED\')) ORDER BY booked_date,id').bind(first,key).all();
  if(!Array.isArray(result?.results)||result.success===false)throw new Error('Management EOD canonical snapshot unavailable');
  return formatManagementEod(result.results,key);
}
