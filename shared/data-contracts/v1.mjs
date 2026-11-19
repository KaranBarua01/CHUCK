/**
 * CHUCK Data Contract v1
 * One dependency-free definition shared by CHUCK Automation and Data Engine.
 * LYNX consumes the versioned JSON result over a separately authorized API.
 * User/client IDs are permanent identifiers, NOT standalone permissions.
 */
export const DATA_CONTRACT_VERSION = 1;
export const BUSINESS_TEAMS = Object.freeze(['SDR', 'COE', 'APM']);
export const ACCOUNT_RESPONSIBILITIES = Object.freeze(['COE', 'SDR', 'ATL', 'APM', 'PM']);
export const FACT_VERIFICATION_STATES = Object.freeze(['VERIFIED', 'OBSERVED', 'INFERRED', 'DISPUTED']);

const trimmed = value => String(value ?? '').trim();
const positiveInt = (value, field) => {
  const number = typeof value === 'number' ? value : Number(trimmed(value));
  if (!Number.isSafeInteger(number) || number <= 0) throw Error(field + ' must be a positive integer.');
  return number;
};
const optionalText = (value, max = 200) => {
  if (value === null || value === undefined || trimmed(value) === '') return null;
  const text = trimmed(value);
  if (text.length > max || /[\u0000-\u001f]/.test(text)) throw Error('Invalid text field.');
  return text;
};

export function requireUserId(id) { return positiveInt(id, 'User ID'); }
export function requireClientId(id) { return positiveInt(id, 'Client ID'); }
export function requireSlackMemberId(id) {
  const value = trimmed(id);
  if (!/^[UW][A-Z0-9]{8,16}$/.test(value)) throw Error('Invalid Slack member ID.');
  return value;
}
export function requireAccountKey(key) {
  const value = optionalText(key, 160);
  if (!value || /[<>]/.test(value)) throw Error('Invalid client account key.');
  return value;
}
export function canonicalUser(row) {
  if (!row) return null;
  return Object.freeze({
    schemaVersion: DATA_CONTRACT_VERSION,
    userId: requireUserId(row.user_id),
    slackMemberId: requireSlackMemberId(row.slack_member_id),
    displayName: optionalText(row.display_name, 160),
    employeeEmail: optionalText(row.employee_email, 240),
    // Profile observations are informational, never access-control authority.
    profileTeamObservation: optionalText(row.operational_team, 24),
    profileActiveObservation: row.operational_active == null ? null : Number(row.operational_active) === 1,
    profileObservedAt: optionalText(row.profile_observed_at_utc, 64)
  });
}
export function canonicalClient(row) {
  if (!row) return null;
  return Object.freeze({
    schemaVersion: DATA_CONTRACT_VERSION,
    clientId: requireClientId(row.client_id),
    accountKey: requireAccountKey(row.account_key),
    displayName: optionalText(row.display_name, 160),
    profileActiveObservation: row.operational_active == null ? null : Number(row.operational_active) === 1,
    profileObservedAt: optionalText(row.profile_observed_at_utc, 64)
  });
}
export function operationalPerson(row) {
  if (!row) return null;
  return Object.freeze({
    slackMemberId: requireSlackMemberId(row.member_id),
    name: optionalText(row.name, 160),
    team: optionalText(row.team, 24),
    role: optionalText(row.role, 24),
    managerSlackMemberId: row.manager_member_id ? requireSlackMemberId(row.manager_member_id) : null,
    active: Number(row.active) === 1,
    // org_people is the temporary current operational authority.
    authority: 'org_people'
  });
}
export function accountOwnerSnapshot(row) {
  if (!row) return null;
  const ownerSlots = {};
  for (const [field, role] of Object.entries({
    coe_member_id: 'COE', sdr_member_id: 'SDR', atl_member_id: 'ATL',
    apm_member_id: 'APM', pm_member_id: 'PM'
  })) {
    const raw = trimmed(row[field]);
    // A source string is NOT assumed to be a registered/verified User ID.
    ownerSlots[role] = raw && raw !== '0' ? raw : null;
  }
  return Object.freeze({
    accountKey: requireAccountKey(row.account),
    active: Number(row.active) === 1,
    ownerSlackReferences: Object.freeze(ownerSlots),
    authority: 'account_team_mapping',
    evidence: 'SOURCE_REFERENCE_UNVERIFIED'
  });
}
const isScalar = value => value === null || typeof value === 'string' ||
  typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean';
const allowedPayload = value => isScalar(value) ||
  Array.isArray(value) && value.length <= 12 && value.every(isScalar);

/**
 * Optional, bounded feature attributes. Never put stable IDs, grants,
 * event timestamps, source provenance or query predicates in this JSON.
 */
export function boundedAttributePackage({namespace, attributes, maxBytes = 3072} = {}) {
  const name = optionalText(namespace, 64);
  if (!name || !/^[a-z][a-z0-9_.-]*$/.test(name)) throw Error('Invalid package namespace.');
  if (!attributes || Object.getPrototypeOf(attributes) !== Object.prototype)
    throw Error('Attributes must be a plain object.');
  const keys = Object.keys(attributes);
  if (keys.length === 0 || keys.length > 8) throw Error('Package must contain 1–8 attributes.');
  for (const key of keys) {
    if (!/^[a-z][a-zA-Z0-9_]{0,47}$/.test(key) || !allowedPayload(attributes[key]))
      throw Error('Invalid package attribute: ' + key);
  }
  const result = {schemaVersion: DATA_CONTRACT_VERSION, namespace: name, attributes};
  if (new TextEncoder().encode(JSON.stringify(result)).length > maxBytes)
    throw Error('Attribute package exceeds storage budget.');
  return Object.freeze(result);
}

/** A claim is verified only if a real named source and reference are supplied. */
export function evidenceBackedFact({
  clientId, subjectType, predicate, value, verification, sourceType,
  sourceRef, observedAt, inferredBy = null
} = {}) {
  const state = trimmed(verification).toUpperCase();
  if (!FACT_VERIFICATION_STATES.includes(state)) throw Error('Unsupported fact verification state.');
  const source = optionalText(sourceType, 64);
  const reference = optionalText(sourceRef, 400);
  if (state === 'VERIFIED' && (!source || !reference))
    throw Error('Verified facts require source type and source reference.');
  const date = optionalText(observedAt, 50);
  if (!date || !Number.isFinite(Date.parse(date))) throw Error('Fact requires a timestamp.');
  if (!isScalar(value) || value === null) throw Error('Fact value must be a non-null scalar.');
  if (state === 'INFERRED' && !optionalText(inferredBy, 100))
    throw Error('Inferred fact requires the inference provider.');
  return Object.freeze({
    schemaVersion: DATA_CONTRACT_VERSION,
    clientId: requireClientId(clientId),
    subjectType: optionalText(subjectType, 64),
    predicate: optionalText(predicate, 96),
    value, verification: state, sourceType: source, sourceRef: reference,
    observedAt: new Date(date).toISOString(),
    inferredBy: state === 'INFERRED' ? optionalText(inferredBy, 100) : null
  });
}
