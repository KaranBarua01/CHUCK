// ======================================================
// CHUCK 3.9.1 - APPROVED CLIENT POLICY SOURCE
// ======================================================
// Optional read-only approved configuration. Absence is explicit; Chuck never
// infers allowed targeting/scheduling policy from QFR history.
// ======================================================

import { normalizeName } from "../../brains/truth/mapping.js";

export function loadClientPolicies(env = {}) {
  const raw = String(env.CHUCK_CLIENT_POLICIES_JSON || "").trim();
  if (!raw) return { available: false, policies: [], error: "not_loaded" };
  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.policies) ? parsed.policies : [];
    return { available: true, policies: list, error: "" };
  } catch {
    return { available: false, policies: [], error: "invalid_config" };
  }
}

export function policyForAccount(env, account) {
  const store = loadClientPolicies(env);
  if (!store.available) return { available: false, policy: null, error: store.error };
  const wanted = normalizeName(account);
  const policy = store.policies.find(item => normalizeName(item?.account || item?.display_name || item?.canonical_name) === wanted) || null;
  return { available: Boolean(policy), policy, error: policy ? "" : "account_policy_not_loaded" };
}
