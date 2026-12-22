/**
 * CHUCK unified administrative event repository v1.
 * Shared append-only audit table; legacy mapping_audit_log is never replaced
 * until explicitly permitted (it is one of the 14 protected original tables).
 * SQL is parameter-bound. Admin writes and management reads require authorization
 * from their owning caller; this module does not issue grants or auth sessions.
 */
import {requireSlackMemberId} from '../data-contracts/v1.mjs';

const clean = v => String(v ?? '').trim();
const KINDS = new Set(['person','account','permission']);
const validObject = value => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const json = (value, field) => {
  if (!validObject(value)) throw Error(field + ' must be a JSON object.');
  const serialized = JSON.stringify(value);
  if (serialized.length > 12000) throw Error(field + ' exceeds audit size limit.');
  return serialized;
};
const requireText = (text, field, limit) => {
  const value = clean(text);
  if (!value || value.length > limit || /[\u0000-\u001f<>]/.test(value))
    throw Error('Invalid ' + field);
  return value;
};
const requestKey = value => {
  const key = requireText(value, 'audit request ID', 120);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/.test(key))
    throw Error('Invalid audit request ID.');
  return key;
};

/**
 * Returns ONE prepared INSERT to include in the same D1.batch() as an
 * approved administrative mutation and the protected legacy mapping audit.
 * Missing or inactive actor -> statement/trigger failure -> batch rollback.
 */
export function prepareAdminEventStatement(db, {
  requestId, sequence = 0, actorMemberId, entityType, entityKey,
  action, before = null, after, reason, sourceSystem = 'LYNX',
  context = {}, recordedAt, requirePreviousChange = false
} = {}) {
  if (!db?.prepare) throw Error('D1 binding is required for audit.');
  const id = requestKey(requestId), actor = requireSlackMemberId(actorMemberId);
  const kind = clean(entityType);
  if (!KINDS.has(kind)) throw Error('Unsupported admin event entity.');
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 99)
    throw Error('Invalid admin event sequence.');
  const key = requireText(entityKey, 'entity key', 180);
  const operation = requireText(action, 'admin action', 64);
  const source = requireText(sourceSystem, 'admin source', 64);
  const why = requireText(reason, 'reason', 500);
  if (why.length < 12) throw Error('Admin audit reason must contain 12+ characters.');
  const stamp = requireText(recordedAt, 'timestamp', 55);
  if (!Number.isFinite(Date.parse(stamp))) throw Error('Invalid admin audit timestamp.');
  return db.prepare(
    'INSERT INTO admin_event_log_v1 ' +
    '(event_id,request_id,event_sequence,actor_user_id,actor_member_id,entity_type,entity_key,' +
    'action,source_system,before_json,after_json,context_json,reason,recorded_at_utc,schema_version,guard) ' +
    'VALUES(?,?,?,(SELECT user_id FROM user_registry WHERE slack_member_id=?),?,?,?,?,?,?,?,?,?,?,1,' +
    'CASE WHEN '+(requirePreviousChange ? 'changes()=1 AND ' : '')+
    'EXISTS(SELECT 1 FROM org_people WHERE member_id=? AND active=1) THEN 1 ELSE 0 END)'
  ).bind('admin:v1:' + id + ':' + sequence, id, sequence, actor, actor, kind, key,
    operation, source, before === null ? null : json(before, 'before'),
    json(after, 'after'), json(context, 'context'), why,
    new Date(stamp).toISOString(), actor);
}


/** Read one append-only request for idempotency. Hashes are in indexed request
 * context; the original per-feature audit history is no longer the authority.
 * Returns null for a genuinely unused request; errors are fail-closed.
 */
export async function recordedAdminRequest(db, requestId) {
 if(!db?.prepare) throw Error('D1 binding is required for administrative audit.');
 const id=requestKey(requestId);
 return db.prepare(
   "SELECT actor_member_id,json_extract(context_json,'$.payloadHash') AS payload_hash " +
   "FROM admin_event_log_v1 WHERE request_id=? AND event_sequence=0 LIMIT 1"
 ).bind(id).first();
}

/**
 * Must receive and call a real backend authorization callback. Deliberately
 * not attached to a public route. LYNX must verify OTP + active grant first.
 */
// Audit sources only Super Admins may list (CHUCK_ANONYMOUS, Karan 22 Dec 2026). The rows
// stay in the append-only ledger; other readers never receive them.
export const SUPER_ADMIN_ONLY_AUDIT_SOURCES = Object.freeze(['CHUCK_ANONYMOUS']);
export function createAdminHistoryRepository(db, {authorize, isSuperAdmin} = {}) {
  if (!db?.prepare || typeof authorize !== 'function')
    throw Error('Admin history requires a D1 binding and an authorization callback.');
  return Object.freeze({
    async list({principal, entityType = '', entityKey = '', limit = 40} = {}) {
      if (!principal || await authorize(principal) !== true)
        throw Error('Administrative history access denied.');
      const n = Math.max(1, Math.min(100, Number(limit) || 40));
      const type = clean(entityType), key = clean(entityKey);
      const clauses = [], params = [];
      if (type) {
        if (!KINDS.has(type)) throw Error('Invalid entity type.');
        clauses.push('entity_type=?'); params.push(type);
      }
      if (key) {
        clauses.push('entity_key=?'); params.push(requireText(key, 'entity key', 180));
      }
      // Both the protected legacy log and new ledger may contain the same
      // request. Preserve both physically but display only the unified event.
      const dedup = "(source_system<>'LEGACY_MAPPING' OR NOT EXISTS (" +
        "SELECT 1 FROM admin_event_log_v1 a WHERE a.request_id=v.request_id " +
        "AND a.event_sequence=v.event_sequence))";
      if (typeof isSuperAdmin !== 'function' || await isSuperAdmin(principal) !== true) {
        clauses.push('source_system NOT IN (' + SUPER_ADMIN_ONLY_AUDIT_SOURCES.map(() => '?').join(',') + ')');
        params.push(...SUPER_ADMIN_ONLY_AUDIT_SOURCES);
      }
      const where = ' WHERE ' + [dedup,...clauses].join(' AND ');
      const q = db.prepare(
        'SELECT event_id,request_id,event_sequence,actor_user_id,actor_member_id,' +
        'entity_type,entity_key,action,source_system,before_json,after_json,context_json,' +
        'reason,recorded_at_utc,schema_version FROM v_admin_history_unified_v1 v' + where +
        ' ORDER BY recorded_at_utc DESC,event_id DESC LIMIT ?'
      );
      const result = await q.bind(...params, n).all();
      return result?.results || [];
    }
  });
}
