/**
 * CHUCK canonical identity and client repositories — read-only v1.
 * Physical tables are referenced HERE, not in new feature implementations.
 * Never use a canonical row's existence/observed role as authorization.
 * Legacy org_people/account_team_mapping remain current operational authority.
 */
import {
  canonicalUser, canonicalClient, operationalPerson, accountOwnerSnapshot,
  requireUserId, requireClientId, requireSlackMemberId, requireAccountKey
} from '../data-contracts/v1.mjs';

const take = result => Array.isArray(result?.results) ? result.results : [];
const requireDb = db => {
  if (!db || typeof db.prepare !== 'function') throw Error('CHUCK_DATA_DB binding is required.');
  return db;
};
const read = async (db, sql, ...params) => db.prepare(sql).bind(...params).first();
const rows = async (db, sql, ...params) =>
  take(await db.prepare(sql).bind(...params).all());

const USER_SQL = 'SELECT user_id,slack_member_id,display_name,employee_email,operational_team,operational_active,profile_observed_at_utc FROM user_registry';
const CLIENT_SQL = 'SELECT client_id,account_key,display_name,operational_active,profile_observed_at_utc FROM client_registry';
const LEGACY_PERSON_SQL = 'SELECT member_id,name,team,role,manager_member_id,active FROM org_people';
const LEGACY_ACCOUNT_SQL = 'SELECT account,coe_member_id,sdr_member_id,atl_member_id,apm_member_id,pm_member_id,active FROM account_team_mapping';

/** One reusable repository for both Workers, without introducing another Worker. */
export function createCanonicalRepository(db) {
  requireDb(db);
  const api = {
    async userById(userId) {
      const row = await read(db, USER_SQL + ' WHERE user_id=? LIMIT 1', requireUserId(userId));
      return canonicalUser(row);
    },
    async userBySlack(slackMemberId) {
      const row = await read(db, USER_SQL + ' WHERE slack_member_id=? LIMIT 1',
        requireSlackMemberId(slackMemberId));
      return canonicalUser(row);
    },
    async clientById(clientId) {
      const row = await read(db, CLIENT_SQL + ' WHERE client_id=? LIMIT 1', requireClientId(clientId));
      return canonicalClient(row);
    },
    async clientByAccountKey(accountKey) {
      const row = await read(db, CLIENT_SQL + ' WHERE account_key=? COLLATE NOCASE LIMIT 1',
        requireAccountKey(accountKey));
      return canonicalClient(row);
    },
    async operationalPerson(slackMemberId) {
      const row = await read(db, LEGACY_PERSON_SQL + ' WHERE member_id=? LIMIT 1',
        requireSlackMemberId(slackMemberId));
      return operationalPerson(row);
    },
    async operationalClientOwners(accountKey) {
      const row = await read(db, LEGACY_ACCOUNT_SQL + ' WHERE account=? LIMIT 1',
        requireAccountKey(accountKey));
      return accountOwnerSnapshot(row);
    },
    async currentClientAssignments(clientId) {
      const results = await rows(db,
        'SELECT a.client_assignment_id,a.client_id,a.user_id,a.responsibility,' +
        'a.evidence_status,a.source_table,a.source_key,u.slack_member_id ' +
        'FROM v_client_team_assignment_rows a JOIN user_registry u ON u.user_id=a.user_id ' +
        'WHERE a.client_id=? AND a.effective_to_utc IS NULL ' +
        'ORDER BY a.responsibility,a.user_id', requireClientId(clientId));
      return results.map(x => Object.freeze({
        assignmentId: x.client_assignment_id == null ? null : Number(x.client_assignment_id),
        clientId: requireClientId(x.client_id),
        userId: requireUserId(x.user_id),
        responsibility: String(x.responsibility),
        slackMemberId: requireSlackMemberId(x.slack_member_id),
        evidenceStatus: String(x.evidence_status),
        sourceTable: String(x.source_table),
        sourceKey: String(x.source_key),
        // Explicit: source evidence is NOT an access grant.
        authorizesAccess: false
      }));
    },
    /** Read-only parity; discrepancies must never be auto-corrected. */
    async userParity(slackMemberId) {
      const id = requireSlackMemberId(slackMemberId);
      const canonical = await api.userBySlack(id);
      const operational = await api.operationalPerson(id);
      const disagreements = [];
      if (!canonical) disagreements.push('REGISTRY_MISSING');
      if (!operational) disagreements.push('OPERATIONAL_MEMBER_MISSING');
      if (canonical && operational) {
        if (canonical.profileTeamObservation !== operational.team) disagreements.push('TEAM_DRIFT');
        if (canonical.profileActiveObservation !== operational.active) disagreements.push('ACTIVE_DRIFT');
      }
      return Object.freeze({canonical, operational, disagreements, parity: disagreements.length === 0});
    },
    async clientParity(accountKey) {
      const account = requireAccountKey(accountKey);
      const canonical = await api.clientByAccountKey(account);
      const operational = await api.operationalClientOwners(account);
      const disagreements = [];
      if (!canonical) disagreements.push('REGISTRY_MISSING');
      if (!operational) disagreements.push('OPERATIONAL_CLIENT_MISSING');
      if (canonical && operational && canonical.profileActiveObservation !== operational.active)
        disagreements.push('ACTIVE_DRIFT');
      return Object.freeze({canonical, operational, disagreements, parity: disagreements.length === 0});
    },
    async pendingCanonicalExceptions() {
      const result = await rows(db,
        "SELECT exception_type,COUNT(*) AS records FROM canonical_migration_exceptions " +
        "WHERE review_status='PENDING' GROUP BY exception_type ORDER BY exception_type");
      return result.map(x => Object.freeze({type: String(x.exception_type), records: Number(x.records)}));
    }
  };
  return Object.freeze(api);
}
