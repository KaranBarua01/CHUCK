// Chuck Phase 2 operator-only authorization boundary.
// No trust is placed in requester/role values supplied by HTTP clients.
export const ROLES = Object.freeze([
  'operator', 'researcher', 'reviewer', 'viewer',
  'collector_service', 'analyst_service',
]);

const PERMISSIONS = Object.freeze({
  operator: Object.freeze([
    'check_db', 'create_job', 'read_own_job', 'read_own_evidence', 'cancel_own_job',
  ]),
  researcher: Object.freeze([
    'create_job', 'read_own_job', 'read_own_evidence', 'cancel_own_job',
  ]),
  reviewer: Object.freeze([]), // Future assignment contract required.
  viewer: Object.freeze(['read_own_job', 'read_own_evidence']),
  collector_service: Object.freeze([]), // No service authentication in Part 1.
  analyst_service: Object.freeze([]),   // No service authentication in Part 1.
});

const ACTOR_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{2,127}$/;
const OWNED_ACTIONS = new Set(['read_own_job', 'read_own_evidence', 'cancel_own_job']);

// Called ONLY after the single server-side MI_API_TOKEN has been validated.
// This DOES NOT enable LYNX multi-user auth or accept untrusted identity headers.
export function currentOperatorPrincipal() {
  return Object.freeze({id: 'phase2-operator', role: 'operator', trusted: true});
}

export function canPerform(principal, action, ownerId) {
  if (!principal || principal.trusted !== true ||
      typeof principal.id !== 'string' || !ACTOR_ID.test(principal.id) ||
      !Object.hasOwn(PERMISSIONS, principal.role) ||
      !PERMISSIONS[principal.role].includes(action)) return false;
  if (OWNED_ACTIONS.has(action)) {
    return typeof ownerId === 'string' && ownerId === principal.id;
  }
  return true;
}
