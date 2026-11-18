/**
 * CHUCK Championship Step 02.
 * Server-side identity, historical constructor attribution and authorization.
 * This module never accepts an authorization role directly from a browser.
 * Caller must first authenticate the LYNX OTP session, then supply its verified
 * publicId + slackMemberId (not request-body fields).
 *
 * Historical membership/identity events are source-controlled and append-only;
 * they are NEVER seeded from today's sdr_reporting_mapping.
 */
const VERIFIED = Symbol('verified-chuck-championship-principal');
const SUPERADMINS = new Set(['U0AVDCE4CNB']); // Sole verified owner; legacy second is not eligible.
const ROLES = new Set(['SDR','ATL','TL','COE','COE_ATL','COE_TL','APM','PM']);
const MEMBER = /^[UW][A-Z0-9]{8,16}$/;
const KNOWN_ACTIONS = new Set([
  'championship.aggregate.read','championship.driver.read',
  'championship.team.summary.read','championship.constructor.read',
  'championship.sagi.calls.read','championship.client.read',
  'championship.employee.role.write','championship.employee.status.write',
  'championship.mapping.write','championship.points.reverse',
  'championship.season.manage','championship.season.exclusion.write',
  'championship.target.sdr.write','championship.target.atl.write',
  'championship.target.workdays.write','championship.target.exception.write',
  'championship.target.read'
]);
const safe = x => String(x ?? '').trim();
const upperRole = x => safe(x).toUpperCase().replace(/[\s-]+/g,'_');
const emailKey = x => safe(x).toLowerCase();
const validDate = x => {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(x + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10) === x;
};
const validEmail = x => {
  const value = emailKey(x);
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
};
const pending = reason => ({ok:false,reason});
async function rows(db, sql, params=[]) {
  if (!db?.prepare) throw Error('D1 unavailable');
  const result = await db.prepare(sql).bind(...params).all();
  if (result?.success===false) throw Error('D1 query failed');
  return result?.results || [];
}
const one = async(db,sql,params=[]) => (await rows(db,sql,params))[0] || null;

/**
 * Called AFTER the LYNX gateway verifies the live, nonexpired OTP cookie.
 * The organization member's CURRENT role is authoritative; OTP role is not.
 * A display name/email alone is never an authentication credential.
 */
export async function resolveChampionshipPrincipal(db,{publicId,slackMemberId}={}) {
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(safe(publicId)) ||
      !MEMBER.test(safe(slackMemberId))) return pending('INVALID_SESSION_IDENTITY');
  try {
    const members=await rows(db,
      'SELECT p.member_id,p.team,p.role,p.active AS org_active,'+
      'i.active AS otp_active,i.verified_at_utc,i.verified_by '+
      'FROM org_people p JOIN lynx_otp_identities i ON i.slack_member_id=p.member_id '+
      'WHERE i.public_id=? AND p.member_id=? LIMIT 2',
      [publicId,slackMemberId]);
    if (members.length !== 1) return pending('IDENTITY_UNRECONCILED');
    const record=members[0],role=upperRole(record.role);
    if (Number(record.org_active)!==1 || Number(record.otp_active)!==1 ||
        !safe(record.verified_at_utc) || !safe(record.verified_by) ||
        !ROLES.has(role) ||
        safe(record.team)!==(['SDR','ATL','TL'].includes(role)?'SDR':
          ['COE','COE_ATL','COE_TL'].includes(role)?'COE':'APM'))
      return pending('IDENTITY_INACTIVE_OR_UNVERIFIED');
    let adminRole='NONE';
    try {
      const base=await one(db,
        "SELECT 1 AS allowed FROM lynx_otp_access_grants WHERE public_id=? AND permission='lynx.admin' AND revoked_at_utc IS NULL LIMIT 1",
        [publicId]);
      if (base?.allowed===1) {
        adminRole='ADMIN';
        if (SUPERADMINS.has(slackMemberId)) {
          const elevated=await one(db,
            'SELECT 1 AS allowed FROM lynx_admin_full_grants WHERE public_id=? AND revoked_at_utc IS NULL LIMIT 1',
            [publicId]);
          if (elevated?.allowed===1) adminRole='SUPER_ADMIN';
        }
      }
    } catch {
      // Missing production grant migration does NOT fabricate an administrator.
      adminRole='NONE';
    }
    const principal={ok:true,memberId:record.member_id,role,
      team:safe(record.team),adminRole};
    Object.defineProperty(principal,VERIFIED,{value:true,enumerable:false});
    return Object.freeze(principal);
  } catch {
    return pending('AUTHORIZATION_DATA_UNAVAILABLE');
  }
}

/**
 * Resolve historic QBO SDR identity from EXACT email, optionally a separately
 * verified effective-dated alias. No name matching, fuzzy mapping, or guessing.
 * Source ownership must already have been verified by the calling service.
 */
async function resolveHistoricalMember(db,{email,achievementDate,sourceMemberId,sourceKind}) {
  const validSourceMember=sourceKind==='CHUCK_SLACK' && MEMBER.test(safe(sourceMemberId));
  if (!validEmail(email) && !validSourceMember) return pending('UNRESOLVED_SDR_IDENTITY');
  const normalized=validEmail(email)?emailKey(email):null;
  const direct=normalized?await rows(db,
    'SELECT member_id FROM org_people WHERE lower(trim(email))=? LIMIT 3',
    [normalized]):[];
  if (direct.length > 1) return pending('CONFLICTING_SDR_IDENTITIES');
  const aliasRows=normalized?await rows(db,
    'SELECT e.member_id,e.action,e.effective_on FROM championship_identity_events e '+
    'WHERE e.alias_kind=\'EMAIL\' AND e.alias_norm=? AND e.effective_on<=? '+
    'AND NOT EXISTS(SELECT 1 FROM championship_identity_events child '+
    'WHERE child.supersedes_event_id=e.event_id) '+
    'ORDER BY e.effective_on DESC LIMIT 3',
    [normalized,achievementDate]):[];
  const latestDate=aliasRows[0]?.effective_on;
  if (latestDate && aliasRows.filter(x=>x.effective_on===latestDate).length!==1)
    return pending('CONFLICTING_SDR_IDENTITIES');
  const latest=aliasRows[0];
  if (latest?.action==='REVOKE') return pending('REVOKED_SDR_ALIAS');
  const fromAlias=latest?.action==='VERIFY'?safe(latest.member_id):null;
  const fromDirectory=direct[0]?.member_id || null;
  if (fromAlias && fromDirectory && fromAlias!==fromDirectory)
    return pending('CONFLICTING_SDR_IDENTITIES');
  const memberId=validSourceMember?sourceMemberId:(fromAlias || fromDirectory);
  if (!memberId || !MEMBER.test(memberId)) return pending('UNRESOLVED_SDR_IDENTITY');
  if (validSourceMember && (fromAlias && fromAlias!==memberId || fromDirectory && fromDirectory!==memberId))
    return pending('CONFLICTING_SDR_IDENTITIES');
  const identity=await rows(db,'SELECT member_id FROM org_people WHERE member_id=? LIMIT 2',[memberId]);
  if (identity.length!==1) return pending('UNRESOLVED_SDR_IDENTITY');
  return {ok:true,memberId};
}

/** 
 * Return historical identity, ATL and TL for the QBO's ORIGINAL achievement
 * date. Mutating a current reporting map cannot change this resolution.
 * Step 03 copies these immutable IDs into the signed points ledger.
 */
export async function resolveHistoricalChampionshipMembership(db,{
  email,achievementDate,sourceKind,sourceMemberId
}={}) {
  if (!validDate(achievementDate)) return pending('INVALID_ACHIEVEMENT_DATE');
  if (achievementDate<'2026-11-01') return pending('OUTSIDE_MVP_SEASON');
  if (!['QFR','CHUCK_SLACK'].includes(sourceKind))
    return pending('UNKNOWN_SOURCE_NAMESPACE');
  try {
    const identity=await resolveHistoricalMember(db,{
      email,achievementDate,sourceKind,sourceMemberId
    });
    if (!identity.ok) return identity;
    const events=await rows(db,
      'SELECT e.event_id,e.sdr_member_id,e.atl_member_id,e.tl_member_id,'+
      'e.action,e.effective_on,e.evidence_ref '+
      'FROM championship_membership_events e WHERE e.sdr_member_id=? '+
      'AND e.effective_on<=? '+
      'AND NOT EXISTS(SELECT 1 FROM championship_membership_events child '+
      'WHERE child.supersedes_event_id=e.event_id) '+
      'ORDER BY e.effective_on DESC LIMIT 3',
      [identity.memberId,achievementDate]);
    const latestDate=events[0]?.effective_on;
    if (!latestDate) return pending('HISTORICAL_MEMBERSHIP_UNVERIFIED');
    if (events.filter(x=>x.effective_on===latestDate).length!==1)
      return pending('HISTORICAL_MEMBERSHIP_CONFLICT');
    const event=events[0];
    if (event.action!=='ASSIGN' || !MEMBER.test(safe(event.atl_member_id)) ||
        !MEMBER.test(safe(event.tl_member_id)))
      return pending('HISTORICAL_MEMBERSHIP_UNASSIGNED');
    return Object.freeze({ok:true,sdrMemberId:identity.memberId,
      atlMemberId:event.atl_member_id,tlMemberId:event.tl_member_id,
      membershipEventId:event.event_id,effectiveOn:event.effective_on,
      evidenceRef:event.evidence_ref});
  } catch {
    // Migration not installed, corrupt data or D1 failures must NEVER infer
    // past ATL from a current mapping or name string.
    return pending('HISTORICAL_IDENTITY_SERVICE_UNAVAILABLE');
  }
}

/**
 * Server record and membership IDs must come from database, not HTTP input.
 * This policy only permits reads and explicitly assigned administration actions;
 * it does not implement any write endpoint or change Admin Control.
 */
export function canAccessChampionship(principal,action,record={}) {
  if (!principal || principal[VERIFIED]!==true || principal.ok!==true ||
      !KNOWN_ACTIONS.has(action)) return false;
  const admin=principal.adminRole==='ADMIN'||principal.adminRole==='SUPER_ADMIN';
  const superAdmin=principal.adminRole==='SUPER_ADMIN';
  if (action==='championship.employee.role.write' ||
      action==='championship.employee.status.write' ||
      action==='championship.mapping.write' ||
      action==='championship.points.reverse' ||
      action==='championship.season.manage' ||
      action==='championship.season.exclusion.write') return superAdmin;
  if (action==='championship.target.workdays.write') return superAdmin;
  if (action==='championship.target.sdr.write')
    return superAdmin || (principal.role==='ATL' &&
      record.sdrMemberId!==principal.memberId && record.atlMemberId===principal.memberId);
  if (action==='championship.target.atl.write')
    return superAdmin || (principal.role==='TL' &&
      record.atlMemberId!==principal.memberId && record.tlMemberId===principal.memberId);
  if (action==='championship.target.exception.write')
    return superAdmin ||
      (record.subjectKind==='SDR' && principal.role==='ATL' &&
        record.sdrMemberId!==principal.memberId && record.atlMemberId===principal.memberId) ||
      (record.subjectKind==='ATL' && principal.role==='TL' &&
        record.atlMemberId!==principal.memberId && record.tlMemberId===principal.memberId);
  if (action==='championship.target.read')
    return admin ||
      (record.subjectKind==='SDR' &&
       ((principal.role==='SDR' && record.sdrMemberId===principal.memberId)||
        (principal.role==='ATL' && record.atlMemberId===principal.memberId)||
        (principal.role==='TL' && record.tlMemberId===principal.memberId))) ||
      (record.subjectKind==='ATL' &&
       ((principal.role==='ATL' && record.atlMemberId===principal.memberId)||
        (principal.role==='TL' && record.tlMemberId===principal.memberId)));
  if (action==='championship.aggregate.read')
    return record.aggregateOnly===true && record.containsClientOrPersonDetails!==true;
  const self=record.sdrMemberId===principal.memberId;
  const inAtl=record.atlMemberId===principal.memberId;
  const inTl=record.tlMemberId===principal.memberId;
  const scoped=principal.role==='SDR'?self:
    principal.role==='ATL'?inAtl:
    principal.role==='TL'?inTl:false;
  if (action==='championship.driver.read') return admin||scoped;
  if (action==='championship.constructor.read') return admin||
    (principal.role==='ATL'&&inAtl)||(principal.role==='TL'&&inTl);
  if (action==='championship.team.summary.read') return admin||
    (record.aggregateOnly===true && record.containsClientOrPersonDetails!==true &&
      ((principal.role==='SDR'&&record.sdrMemberId===principal.memberId)||
       (principal.role==='ATL'&&inAtl)||(principal.role==='TL'&&inTl)));
  if (action==='championship.sagi.calls.read') return admin ||
    (principal.role==='ATL'&&inAtl)||(principal.role==='TL'&&inTl);
  if (action==='championship.client.read') {
    // Account owner lists must be derived from trusted account_team_mapping.
    const linked=Array.isArray(record.authorizedMemberIds) &&
      record.authorizedMemberIds.includes(principal.memberId);
    return admin || linked;
  }
  return false;
}
