// Owner-only, localhost-only operational migration. Never deployed.
// The only permitted mutation is inserting precisely these three verified
// Slack identities as active PMs (team APM), with matching audit rows.
// A person who already has another org role is NEVER overwritten.
const TARGETS=Object.freeze([
  {id:'U0B07Q1JREX',name:'Pedro Palacios',email:'Pedro.P@insidejobsales.com'},
  {id:'U0BFWF3T0H5',name:'Baruch Beltran',email:'baruch.b@insidejobsales.com'},
  {id:'U0C3ZASSW81',name:'Sergio Lopez Valero',email:'Sergio.V@insidejobsales.com'}
]);
const ACTOR='GITHUB:KaranBarua01';
const asJson=(body,status=200)=>new Response(JSON.stringify(body),
  {status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const norm=value=>String(value??'').trim().toLowerCase();
const idList=TARGETS.map(target=>target.id);
const mailList=TARGETS.map(target=>norm(target.email));
const auditKeys=TARGETS.map(target=>'ORG_PM_REGISTRATION_20261113_'+target.id);

async function inspect(db){
  const [rows,emails,schema,audits]=await Promise.all([
    db.prepare('SELECT member_id,name,email,team,role,manager_member_id,active FROM org_people WHERE member_id IN (?,?,?)').bind(...idList).all(),
    db.prepare('SELECT member_id,LOWER(TRIM(email)) AS email FROM org_people WHERE LOWER(TRIM(email)) IN (?,?,?)').bind(...mailList).all(),
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('org_people','mapping_audit_log')").all(),
    db.prepare('SELECT change_id,entity_key,action,changed_by_member_id '+
      'FROM mapping_audit_log WHERE change_id IN (?,?,?)').bind(...auditKeys).all()
  ]);
  if((schema.results||[]).length!==2)throw Error('Required organization tables not present');
  const stored=new Map((rows.results||[]).map(row=>[row.member_id,row]));
  const emailOwners=new Map();
  for(const row of (emails.results||[])){
    const owners=emailOwners.get(row.email)||new Set();
    owners.add(row.member_id);
    emailOwners.set(row.email,owners);
  }
  const validAudits=new Set((audits.results||[]).filter(row=>
    row.action==='add' && row.changed_by_member_id===ACTOR &&
    row.change_id==='ORG_PM_REGISTRATION_20261113_'+row.entity_key
  ).map(row=>row.entity_key));
  const inspected=TARGETS.map(target=>{
    const row=stored.get(target.id);
    let status='MISSING';
    if([...(emailOwners.get(norm(target.email))||[])].some(id=>id!==target.id))
      status='CONFLICT_DUPLICATE_EMAIL';
    else if(row){
      if(norm(row.email)!==norm(target.email))status='CONFLICT_IDENTITY_EMAIL';
      else if(row.role!=='PM'||row.team!=='APM')status='CONFLICT_OTHER_ROLE';
      else if(Number(row.active)!==1||String(row.manager_member_id??'').trim()!=='')
        status='CONFLICT_INACTIVE_OR_MANAGER';
      else status='PM_ACTIVE';
    }
    return {id:target.id,status,existing_role:row?.role||null,
      existing_team:row?.team||null};
  });
  return {ready:inspected.every(x=>['MISSING','PM_ACTIVE'].includes(x.status)),rows:inspected,
    new_records:inspected.filter(x=>x.status==='MISSING').length,
    existing_pm:inspected.filter(x=>x.status==='PM_ACTIVE').length,
    audit_entries:validAudits.size,
    audit_by_id:TARGETS.map(t=>({id:t.id,has_entry:validAudits.has(t.id)}))};
}
export default {
  async fetch(request,env){
    const path=new URL(request.url).pathname;
    if(request.method!=='POST'||!['/preflight','/preview','/apply'].includes(path)||
      !env.PM_ASSIGN_TOKEN||env.PM_ASSIGN_TOKEN.length<32||
      request.headers.get('x-pm-assign-token')!==env.PM_ASSIGN_TOKEN)
      return new Response('Not Found',{status:404});
    const db=env.CHUCK_DATA_DB;
    if(!db?.prepare||!db?.batch)return asJson({ok:false,error:'binding_unavailable'},503);
    try{
      if(path==='/preflight'){
        await db.prepare('SELECT member_id FROM org_people WHERE 0').all();
        await db.prepare('SELECT change_id FROM mapping_audit_log WHERE 0').all();
        return asJson({ok:true,database:'injcoedb',read_only:true});
      }
      const before=await inspect(db);
      if(path==='/preview')return asJson({ok:true,database:'injcoedb',preview:before,changes:0});
      if(!before.ready)return asJson({ok:false,error:'role_conflict_no_changes',before},409);
      const toInsert=TARGETS.filter(target=>before.rows.find(
        row=>row.id===target.id)?.status==='MISSING');
      if(!toInsert.length)return asJson({ok:true,database:'injcoedb',updated:0,
        status:'already_all_pms',after:before});
      const now=new Date().toISOString();
      const statements=[];
      for(const target of toInsert){
        statements.push(db.prepare('INSERT INTO org_people '+
          '(member_id,name,email,team,role,manager_member_id,active,created_at,updated_at,updated_by_member_id) '+
          "VALUES (?,?,?,?,?,NULL,1,?,?,?)")
          .bind(target.id,target.name,target.email,'APM','PM',now,now,ACTOR));
        const after={member_id:target.id,name:target.name,email:target.email,
          team:'APM',role:'PM',manager_member_id:'',active:1};
        statements.push(db.prepare(
          'INSERT INTO mapping_audit_log '+
          '(change_id,entity_type,entity_key,action,field_name,old_value,new_value,changed_by_member_id,changed_at) '+
          'VALUES (?,?,?,?,?,?,?,?,?)'
        ).bind('ORG_PM_REGISTRATION_20261113_'+target.id,'person',target.id,'add',
          'role','{}',JSON.stringify(after),ACTOR,now));
      }
      // D1 batch is atomic: primary-key/audit conflicts roll back all additions.
      await db.batch(statements);
      const after=await inspect(db);
      if(!after.ready||after.new_records!==0||after.existing_pm!==3)
        throw Error('Post-write role verification failed');
      for(const target of toInsert){
        const audit=await db.prepare('SELECT change_id FROM mapping_audit_log WHERE change_id=? '+
          'AND entity_type=? AND entity_key=? AND action=?').bind(
          'ORG_PM_REGISTRATION_20261113_'+target.id,'person',target.id,'add').first();
        if(!audit)throw Error('PM role audit missing for '+target.id);
      }
      return asJson({ok:true,database:'injcoedb',updated:toInsert.length,
        status:'completed',after});
    }catch(error){
      // Never return SQL, names, emails or sensitive database messages.
      console.warn('PM role operation failed; consult sanitized result');
      return asJson({ok:false,error:'operation_failed',changes:'unknown_check_audit'},503);
    }
  }
};
