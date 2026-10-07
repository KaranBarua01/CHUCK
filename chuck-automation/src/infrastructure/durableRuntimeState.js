// ======================================================
// CHUCK 3.3.0-alpha.2.5 - DURABLE RUNTIME STATE
// ======================================================
// Reuses the existing CONVERSATION_STATE Durable Object namespace for
// short-lived infrastructure coordination. Distinct object names keep
// conversation memory, Slack deduplication, counters and persisted truth
// snapshots isolated without adding a new binding or migration.
// ======================================================

const RUNTIME_PREFIX = "chuck:v3.3:runtime:";

export function hasDurableRuntimeState(env) {
  return Boolean(getNamespace(env));
}

export async function claimRuntimeKey(env, key, ttlSeconds = 600, metadata = {}) {
  const stub = getStub(env, `claim:${key}`);
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "claim",
      ttlSeconds,
      leaseSeconds: Math.max(5, Number(metadata?.leaseSeconds || 30)),
      retryAttempt: Math.max(1, Number(metadata?.retryAttempt || 1)),
      claimOwner: String(metadata?.claimOwner || "").trim(),
      requestId: String(metadata?.requestId || "").trim()
    })
  });

  if (!response.ok) {
    throw new Error(`Durable runtime claim failed (${response.status}).`);
  }

  return response.json();
}


export async function completeRuntimeKeyClaim(env, key, ttlSeconds = 600, metadata = {}) {
  const stub = getStub(env, `claim:${key}`);
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "complete",
      ttlSeconds,
      claimOwner: String(metadata?.claimOwner || "").trim(),
      requestId: String(metadata?.requestId || "").trim()
    })
  });

  if (!response.ok) {
    throw new Error(`Durable runtime claim completion failed (${response.status}).`);
  }

  return response.json();
}

export async function consumeRuntimeCounter(env, key, limit, ttlSeconds = 3600) {
  const stub = getStub(env, `counter:${key}`);
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/counter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      limit: Math.max(1, Number(limit || 1)),
      ttlSeconds
    })
  });

  if (!response.ok) {
    throw new Error(`Durable runtime counter failed (${response.status}).`);
  }

  return response.json();
}

export async function readRuntimeValue(env, key) {
  const stub = getStub(env, `value:${key}`);
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/value", {
    method: "GET"
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Durable runtime value read failed (${response.status}).`);
  }

  const body = await response.json();
  return body?.value ?? null;
}

export async function writeRuntimeValue(env, key, value, ttlSeconds = 3600) {
  const stub = getStub(env, `value:${key}`);
  if (!stub) return false;

  const response = await stub.fetch("https://runtime-state.local/infra/value", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value, ttlSeconds })
  });

  if (!response.ok) {
    throw new Error(`Durable runtime value write failed (${response.status}).`);
  }

  return true;
}


export async function appendRuntimeTimeline(env, key, entry, ttlSeconds = 21600) {
  const stub = getStub(env, `timeline:${key}`);
  if (!stub) return false;
  const response = await stub.fetch("https://runtime-state.local/infra/timeline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entry, ttlSeconds })
  });
  if (!response.ok) throw new Error(`Durable runtime timeline append failed (${response.status}).`);
  return true;
}

export async function readRuntimeTimelineBefore(env, key, beforeTs = "") {
  const stub = getStub(env, `timeline:${key}`);
  if (!stub) return null;
  const suffix = beforeTs ? `?before=${encodeURIComponent(String(beforeTs))}` : "";
  const response = await stub.fetch(`https://runtime-state.local/infra/timeline${suffix}`, { method: "GET" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Durable runtime timeline read failed (${response.status}).`);
  const body = await response.json();
  return body?.entry || null;
}

export async function readLearningRegistry(env) {
  const stub = getStub(env, "learning:global");
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/learning", {
    method: "GET"
  });

  if (!response.ok) {
    throw new Error(`Durable learning registry read failed (${response.status}).`);
  }

  const body = await response.json();
  return body?.registry || null;
}

export async function mutateLearningRegistry(env, action, payload = {}) {
  const stub = getStub(env, "learning:global");
  if (!stub) return null;

  const response = await stub.fetch("https://runtime-state.local/infra/learning", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Durable learning registry mutation failed (${response.status}): ${body?.error || "unknown error"}`);
  }

  return body;
}

export async function deleteRuntimeValue(env, key) {
  const stub = getStub(env, `value:${key}`);
  if (!stub) return false;

  const response = await stub.fetch("https://runtime-state.local/infra/value", {
    method: "DELETE"
  });

  if (!response.ok && response.status !== 404) {
    throw new Error(`Durable runtime value delete failed (${response.status}).`);
  }

  return true;
}

function getNamespace(env) {
  const namespace = env?.CONVERSATION_STATE;
  if (!namespace) return null;

  if (typeof namespace.getByName === "function") return namespace;
  if (typeof namespace.idFromName === "function" && typeof namespace.get === "function") return namespace;
  return null;
}

function getStub(env, logicalKey) {
  const namespace = getNamespace(env);
  if (!namespace) return null;

  const objectName = `${RUNTIME_PREFIX}${String(logicalKey || "default")}`;

  if (typeof namespace.getByName === "function") {
    return namespace.getByName(objectName);
  }

  return namespace.get(namespace.idFromName(objectName));
}
