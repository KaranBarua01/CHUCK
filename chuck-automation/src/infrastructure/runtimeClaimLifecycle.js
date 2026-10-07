export const CLAIM_PROCESSING = 'PROCESSING';
export const CLAIM_COMPLETED = 'COMPLETED';

export function decideRuntimeClaim(existing, options = {}) {
  const now = Math.max(0, Number(options.now || Date.now()));
  const leaseSeconds = Math.max(5, Number(options.leaseSeconds || 30));
  const retryAttempt = Math.max(1, Number(options.retryAttempt || 1));
  const prior = existing && typeof existing === 'object' ? existing : null;

  if (String(prior?.status || '').toUpperCase() === CLAIM_COMPLETED) {
    return {
      acquire: false,
      duplicate: true,
      state: CLAIM_COMPLETED,
      recovered: false,
      prior
    };
  }

  const priorClaimedAt = Number(prior?.claimedAt || 0);
  const priorLeaseUntil = Number(
    prior?.leaseUntil ||
    (priorClaimedAt ? priorClaimedAt + leaseSeconds * 1000 : 0)
  );
  const leaseExpired = Boolean(prior && (!priorLeaseUntil || now >= priorLeaseUntil));
  const queueRetry = retryAttempt > 1;

  if (prior && !leaseExpired && !queueRetry) {
    return {
      acquire: false,
      duplicate: true,
      state: CLAIM_PROCESSING,
      recovered: false,
      inFlight: true,
      leaseUntil: priorLeaseUntil,
      prior
    };
  }

  const record = {
    status: CLAIM_PROCESSING,
    claimedAt: now,
    updatedAt: now,
    leaseUntil: now + leaseSeconds * 1000,
    claimOwner: String(options.claimOwner || '').trim(),
    requestId: String(options.requestId || '').trim(),
    retryAttempt
  };

  return {
    acquire: true,
    duplicate: false,
    state: CLAIM_PROCESSING,
    recovered: Boolean(prior),
    recoveryReason: prior ? (queueRetry ? 'queue-retry' : 'lease-expired') : '',
    record,
    prior
  };
}

export function completeRuntimeClaim(existing, options = {}) {
  const now = Math.max(0, Number(options.now || Date.now()));
  const prior = existing && typeof existing === 'object' ? existing : {};
  return {
    ...prior,
    status: CLAIM_COMPLETED,
    completedAt: now,
    updatedAt: now,
    leaseUntil: 0,
    claimOwner: String(options.claimOwner || prior.claimOwner || '').trim(),
    requestId: String(options.requestId || prior.requestId || '').trim()
  };
}

export function isCompletedRuntimeClaim(value) {
  return String(value?.status || '').toUpperCase() === CLAIM_COMPLETED;
}
