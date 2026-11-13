// CHUCK application-level administrative permission overlay.
// This does NOT change org_people's operational role, Slack workspace admins,
// Cloudflare/GitHub permissions or external provider access.
//
// Strict allowlist of signed Slack user IDs. Never grant from a display name,
// email address, user-provided text, a Slack mention or a request parameter.
const value=x=>String(x??'').trim();
const allowlist=raw=>new Set(value(raw).split(',').map(value)
  .filter(id=>/^U[A-Z0-9]{8,}$/.test(id)));

// The sole CHUCK app-level Super Admin owner. Operations roles remain separate.
// A wider deployment allowlist can never add another Super Admin.
export const CHUCK_SUPERADMIN_SLACK_MEMBER_ID='U0AVDCE4CNB';
export const CHUCK_ADMIN_ROLE='CHUCK_ADMIN';
export function isChuckSuperAdmin(env,userId){
  const id=value(userId);
  return id===CHUCK_SUPERADMIN_SLACK_MEMBER_ID&&
    allowlist(env?.CHUCK_SUPERADMIN_USER_IDS).has(id);
}
export function effectiveChuckRole(env,userId,person=null){
  return isChuckSuperAdmin(env,userId)?CHUCK_ADMIN_ROLE:value(person?.role);
}

// Existing explicit Mapping/Drive Admin permission continues to require
// its own password, source channel, request signature and audit controls.
// Do not displace previous administrators using CHUCK_ADMIN_USER_IDS.
export function isAdminUserAllowed(env,userId){
  if(isChuckSuperAdmin(env,userId))return true;
  const configured=allowlist(env?.CHUCK_ADMIN_USER_IDS);
  if(configured.size===0)return true; // preserve legacy password/channel policy
  return configured.has(value(userId));
}
