// CHUCK application-level administrative permission overlay.
// This does NOT change org_people's operational role, Slack workspace admins,
// Cloudflare/GitHub permissions or external provider access.
//
// Strict allowlist of signed Slack user IDs. Never grant from a display name,
// email address, user-provided text, a Slack mention or a request parameter.
const value=x=>String(x??'').trim();
const allowlist=raw=>new Set(value(raw).split(',').map(value)
  .filter(id=>/^U[A-Z0-9]{8,}$/.test(id)));

// Exactly one verified CHUCK owner identity may hold Super Admin.
// The runtime allowlist can RESTRICT this identity, never promote anyone else.
export const CHUCK_SUPERADMIN_SLACK_MEMBER_ID='U0AVDCE4CNB';
export const CHUCK_APPROVED_SUPERADMINS=Object.freeze([CHUCK_SUPERADMIN_SLACK_MEMBER_ID]);
// LYNX eligibility is separate from Slack-wide CHUCK_ADMIN. The private
// bridge requires verified active OTP, base admin and a live full grant.
export const LYNX_SECOND_SUPERADMIN_SLACK_MEMBER_ID='U0BGWJ4LFBM';
export const LYNX_APPROVED_SUPERADMINS=Object.freeze([CHUCK_SUPERADMIN_SLACK_MEMBER_ID,LYNX_SECOND_SUPERADMIN_SLACK_MEMBER_ID]);
export function isLynxSuperAdminIdentity(env,userId){
 return LYNX_APPROVED_SUPERADMINS.includes(value(userId))&&
  isChuckSuperAdmin(env,CHUCK_SUPERADMIN_SLACK_MEMBER_ID);
}
export const CHUCK_ADMIN_ROLE='CHUCK_ADMIN';
export function isChuckSuperAdmin(env,userId){
  const id=value(userId);
  return CHUCK_APPROVED_SUPERADMINS.includes(id)&&
    allowlist(env?.CHUCK_SUPERADMIN_USER_IDS).has(id);
}
export function effectiveChuckRole(env,userId,person=null){
  return isChuckSuperAdmin(env,userId)?CHUCK_ADMIN_ROLE:value(person?.role);
}

// Legacy Mapping Admin allowlist may see health, mapping records, help,
// history and cancel their own pending flows, but MUST NOT mutate records.
// CHUCK Mapping Admin's run handler separately gates every write to Super Admin.
export function isAdminUserAllowed(env,userId){
  if(isChuckSuperAdmin(env,userId))return true;
  const configured=allowlist(env?.CHUCK_ADMIN_USER_IDS);
  if(configured.size===0)return true; // preserve existing read/cancel policy
  return configured.has(value(userId));
}
