// Provision ordinary SDR login only from the existing authorized onboarding
// transaction. Never create administrator grants or sessions here.
const memberPattern=/^[UW][A-Z0-9]{8,16}$/;
const validDirectoryEmail=v=>typeof v==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
const SLACK_MEMBER_VERIFICATION='SLACK_USERS_INFO_EXACT_ACTIVE_WORKSPACE_MEMBER';
const invalid=(status,message)=>({ok:false,status,message});
export async function verifySdrSlackIdentity(env,person,fetcher=fetch){
 const token=env?.SLACK_BOT_TOKEN;
 if(!token)return invalid(503,'Slack identity verification unavailable; no employee was created.');
 if(person?.role!=='SDR'||person?.team!=='SDR'||Number(person?.active)!==1||
    !memberPattern.test(person?.member_id||'')||!validDirectoryEmail(person?.email))
  return invalid(400,'An active SDR with a registered Member ID and valid directory email is required.');
 try{
  const url=new URL('https://slack.com/api/users.info');
  url.searchParams.set('user',person.member_id);
  const headers={Authorization:'Bearer '+token};
  const [profileResponse,workspaceResponse]=await Promise.all([
   fetcher(url.toString(),{headers,signal:AbortSignal.timeout(6000)}),
   fetcher('https://slack.com/api/auth.test',{method:'POST',headers,signal:AbortSignal.timeout(6000)})
  ]);
  const [profile,workspace]=await Promise.all([profileResponse.json(),workspaceResponse.json()]);
  if(!profileResponse.ok||!workspaceResponse.ok||!workspace.ok)
   return invalid(503,'Slack verification unavailable; retry onboarding.');
  if(!profile.ok){
   if(['user_not_found','users_not_found','user_not_visible'].includes(profile.error))
    return invalid(409,'Slack member not found in the company workspace. Check the member ID.');
   return invalid(503,'Slack profile verification unavailable; retry onboarding.');
  }
  const user=profile.user;
  if(!user||user.id!==person.member_id||user.deleted!==false||user.is_bot===true||
     user.is_app_user===true||user.is_stranger===true||user.is_restricted===true||
     user.is_ultra_restricted===true||!workspace.team_id||user.team_id!==workspace.team_id)
   return invalid(409,'Slack member must be an active internal employee in the company workspace.');
  // Slack Member ID is the canonical authentication identity. The company
  // directory owns employee email; Slack profile email is neither required
  // nor authoritative. Caller must still require a separate employee consent
  // challenge and the existing directory uniqueness and snapshot guards.
  return {ok:true,publicId:crypto.randomUUID(),verification:SLACK_MEMBER_VERIFICATION};
 }catch{
  return invalid(503,'Slack identity verification unavailable; retry onboarding.');
 }
}
export function prepareSdrLoginStatements(db,{person,login,actor,requestId,at}){
 if(!login?.ok||login.verification!==SLACK_MEMBER_VERIFICATION||
    !/^[0-9a-f-]{36}$/i.test(login.publicId||'')||
    !memberPattern.test(person?.member_id||'')||!memberPattern.test(actor||'')||
    person?.role!=='SDR'||person?.team!=='SDR'||Number(person?.active)!==1)
  throw Error('Unverified SDR login provisioning');
 // Run after canonical creation and guarded reporting projection. The insert
 // is deliberately not an upsert: a raced/conflicting identity aborts the
 // entire onboarding batch instead of reviving or overwriting an identity.
 return [
  db.prepare("INSERT INTO lynx_otp_identities (public_id,slack_member_id,display_name,role,sdr_email,atl_name,tl_name,active,verified_by,verified_at_utc,updated_at_utc) "+
   "SELECT ?,p.member_id,p.name,'sdr',p.email,r.atl_name,r.tl_name,1,?,?,? "+
   "FROM org_people p JOIN sdr_reporting_mapping r ON r.sdr_member_id=p.member_id AND r.active=1 "+
   "WHERE p.member_id=? AND p.team='SDR' AND p.role='SDR' AND p.active=1 "+
   "AND LOWER(TRIM(p.email))=LOWER(TRIM(?)) AND r.atl_member_id=p.manager_member_id"
  ).bind(login.publicId,login.verification+':'+actor,at,at,person.member_id,person.email),
  db.prepare('INSERT INTO lynx_admin_mapping_write_guard(request_id,step,guard) VALUES(?,?,changes())')
   .bind(requestId,'sdr_login_identity')
 ];
}
