// ======================================================
// CHUCK 3.9.16 - IMMUTABLE ANSWER PROVENANCE
// ======================================================
// QueryPlan = what Chuck intended/executed.
// AnswerEnvelope = what Chuck actually answered.
// ConversationState stores pointers; Slack message timestamps index envelopes.
// ======================================================

import {
  hasDurableRuntimeState,
  readRuntimeValue,
  writeRuntimeValue
} from "../../infrastructure/durableRuntimeState.js";

export const ANSWER_ENVELOPE_SCHEMA = "chuck-answer-envelope-v1";
const DEFAULT_TTL_SECONDS = 21600;
const LOCAL = new Map();

export function prepareAnswerEnvelope(context, {
  plan = null,
  result = null,
  response = "",
  previousAnswerId = "",
  validation = null,
  warnings = null
} = {}) {
  if (!plan || !result || result?.kind === "clarification") return null;

  const queryPlan = deepClone(plan?.queryPlan || plan || null);
  const planId = String(queryPlan?.plan_id || plan?.intelligenceMeta?.plan_id || stableId("plan", context?.requestId, context?.messageTs, plan?.intent));
  const answerId = stableId("ans", context?.requestId, context?.messageTs, planId, Date.now(), randomToken());
  const evidenceResponseIds = unique([
    ...(Array.isArray(result?.recordIds) ? result.recordIds : []),
    ...(Array.isArray(result?.metadata?.canonicalResult?.lineage?.record_ids) ? result.metadata.canonicalResult.lineage.record_ids : []),
    ...(Array.isArray(result?.canonicalResult?.lineage?.record_ids) ? result.canonicalResult.lineage.record_ids : [])
  ]).map(String);
  const metadata = result?.metadata && typeof result.metadata === "object"
    ? result.metadata
    : result?.businessMetadata && typeof result.businessMetadata === "object"
      ? result.businessMetadata
      : {};
  const source = result?.metadata?.provenance?.sources ||
    result?.metadata?.canonicalResult?.lineage?.source ||
    result?.canonicalResult?.lineage?.source ||
    "Approved operational source";
  const effectiveValidation = validation || metadata.validation || metadata.validation_result || null;
  const counts = recordCounts(result, evidenceResponseIds);
  const normalizedValidation = normalizeEnvelopeValidation(effectiveValidation, {
    plan,
    result,
    counts
  });

  return deepFreeze({
    schema: ANSWER_ENVELOPE_SCHEMA,
    answerId,
    requestId: String(context?.requestId || ""),
    planId,
    conversationKey: String(context?.conversationKey || ""),
    workspaceId: workspaceId(context),
    channelId: String(context?.channelId || ""),
    requesterId: String(context?.userId || context?.actorId || ""),
    requestMessageTs: String(context?.messageTs || context?.timestamp || ""),
    renderedMessageTs: "",
    previousAnswerId: String(previousAnswerId || ""),
    intent: String(plan?.intent || queryPlan?.intent || "business-result"),
    planSnapshot: deepClone(plan),
    queryPlanSnapshot: queryPlan,
    resultSnapshot: compactResultSnapshot(result),
    summary: String(response || result?.summary || result?.memorySummary || "").slice(0, 12000),
    evidenceResponseIds,
    source: deepClone(source),
    dateBasis: String(queryPlan?.scope?.period?.date_field || plan?.dateBasis || ""),
    validation: normalizedValidation,
    warnings: deepClone(warnings || result?.warnings || []),
    provenance: deepClone(result?.metadata?.provenance || result?.provenance || result?.metadata?.canonicalResult?.lineage || result?.canonicalResult?.lineage || {}),
    recordCounts: counts,
    createdAt: Date.now()
  });
}

function normalizeEnvelopeValidation(value, { plan, result, counts } = {}) {
  const source = value && typeof value === "object" ? deepClone(value) : null;
  if (!source) {
    return deepFreeze({
      ok: false,
      status: "FAIL",
      semanticContractPassed: false,
      recordValidationPassed: false,
      countValidationPassed: false,
      warnings: ["Validation metadata missing; AnswerEnvelope cannot be marked PASS."]
    });
  }

  const warnings = unique([
    ...(Array.isArray(source.warnings) ? source.warnings : []),
    ...(Array.isArray(source.nonblocking_warnings) ? source.nonblocking_warnings.map(item => item?.message || String(item || "")) : [])
  ]).filter(Boolean);
  const sourcePassed = source.ok !== false && !["FAIL", "BLOCKED"].includes(String(source.status || "").toUpperCase());
  const semanticContractPassed = sourcePassed && plan?.semanticContract?.ok !== false;
  const canonicalValidation = result?.metadata?.canonical_record_validation;
  const recordValidationPassed = sourcePassed && canonicalValidation?.ok !== false;
  const countValidationPassed = sourcePassed && recordCountsAreConsistent(counts);
  const ok = sourcePassed && semanticContractPassed && recordValidationPassed && countValidationPassed;
  const status = ok ? (warnings.length ? "PASS_WITH_WARNINGS" : "PASS") : "FAIL";

  return deepFreeze({
    ...source,
    ok,
    status,
    semanticContractPassed,
    recordValidationPassed,
    countValidationPassed,
    warnings
  });
}

function recordCountsAreConsistent(counts = {}) {
  const values = [
    counts.basePopulationCount,
    counts.eligibleRecordCount,
    counts.returnedRecordCount,
    counts.displayedRecordCount,
    counts.evidenceCount
  ];
  if (!values.every(value => Number.isFinite(Number(value)) && Number(value) >= 0)) return false;
  if (Number(counts.returnedRecordCount) > Number(counts.eligibleRecordCount)) return false;
  if (Number(counts.eligibleRecordCount) > Number(counts.basePopulationCount)) return false;
  if (Number(counts.evidenceCount) > Number(counts.returnedRecordCount)) return false;
  return true;
}

export async function persistPreparedAnswer(context, prepared, renderedMessageTs = "", ttlSeconds = DEFAULT_TTL_SECONDS) {
  if (!prepared?.answerId) return null;
  const envelope = deepFreeze({ ...deepClone(prepared), renderedMessageTs: String(renderedMessageTs || "") });
  await storeValue(context?.env, answerKey(context, envelope.answerId), envelope, ttlSeconds);

  // Index BOTH sides of the visible exchange. Slack threads may be opened on
  // either the user's request message or Chuck's response message.
  if (envelope.requestMessageTs) {
    await bindMessage(context, envelope.channelId, envelope.requestMessageTs, envelope.answerId, ttlSeconds, envelope.requesterId);
  }
  if (envelope.renderedMessageTs) {
    await bindMessage(context, envelope.channelId, envelope.renderedMessageTs, envelope.answerId, ttlSeconds, envelope.requesterId);
  }
  return envelope;
}

export async function storeAnswerEnvelope(context, envelope, ttlSeconds = DEFAULT_TTL_SECONDS) {
  if (!envelope?.answerId) return null;
  const frozen = deepFreeze(deepClone(envelope));
  await storeValue(context?.env, answerKey(context, frozen.answerId), frozen, ttlSeconds);
  return frozen;
}

export async function loadAnswerEnvelope(context, answerId) {
  const id = String(answerId || "").trim();
  if (!id) return null;
  const value = await loadValue(context?.env, answerKey(context, id));
  return value?.schema === ANSWER_ENVELOPE_SCHEMA ? deepClone(value) : null;
}

export async function resolveAnswerIdForMessage(context, channelId, messageTs, requesterId = "") {
  const channel = String(channelId || context?.channelId || "").trim();
  const ts = String(messageTs || "").trim();
  if (!channel || !ts) return "";
  const scoped = requesterId || context?.userId || context?.actorId || "";
  if (scoped) {
    const own = await loadValue(context?.env, messageIndexKey(context, channel, ts, scoped));
    if (own?.answerId) return String(own.answerId);
  }
  // Shared index intentionally omits requester: a different human may reply in
  // a channel thread to the exact parent answer. The answer itself remains
  // immutable and no root conversation state is shared.
  const shared = await loadValue(context?.env, sharedMessageIndexKey(context, channel, ts));
  return String(shared?.answerId || "");
}

export async function resolveAnswerForMessage(context, channelId, messageTs, requesterId = "") {
  const answerId = await resolveAnswerIdForMessage(context, channelId, messageTs, requesterId);
  return answerId ? loadAnswerEnvelope(context, answerId) : null;
}

export async function hasAnswerForMessage(context, channelId, messageTs) {
  return Boolean(await resolveAnswerIdForMessage(context, channelId, messageTs));
}

export async function resolveCurrentAnswerEnvelope(context, memory = null) {
  const direct = String(memory?.lastAnswerId || context?.previousAnswerId || "").trim();
  if (direct) {
    const found = await loadAnswerEnvelope(context, direct);
    if (found) return found;
  }
  const parentTs = String(context?.threadTs || context?.parentTs || "").trim();
  if (parentTs) {
    const fromParent = await resolveAnswerForMessage(context, context?.channelId, parentTs, context?.userId || context?.actorId || "");
    if (fromParent) return fromParent;
  }
  return null;
}

async function bindMessage(context, channelId, messageTs, answerId, ttlSeconds, requesterId) {
  const payload = { answerId, channelId, messageTs, requesterId, boundAt: Date.now() };
  if (requesterId) await storeValue(context?.env, messageIndexKey(context, channelId, messageTs, requesterId), payload, ttlSeconds);
  await storeValue(context?.env, sharedMessageIndexKey(context, channelId, messageTs), payload, ttlSeconds);
}

function compactResultSnapshot(result) {
  const metadata = result?.metadata && typeof result.metadata === "object" ? result.metadata : {};
  const isDrilldown = String(result?.kind || "") === "record-drilldown";
  return deepClone({
    kind: result?.kind || "",
    title: String(result?.title || "").slice(0, 600),
    summary: String(result?.summary || result?.memorySummary || "").slice(0, 12000),
    recordIds: unique(result?.recordIds || []).map(String).slice(0, 500),
    rows: compactEnvelopeRows(result?.rows, isDrilldown ? 20 : 80),
    metadata: compactEnvelopeMetadata(metadata, isDrilldown),
    canonicalResult: compactEnvelopeStructured(metadata?.canonicalResult || result?.canonicalResult || null, { maxDepth: 6, maxArray: 80, maxKeys: 60, maxString: 1200 }),
    provenance: compactEnvelopeStructured(result?.provenance || metadata?.provenance || null, { maxDepth: 5, maxArray: 50, maxKeys: 50, maxString: 800 }),
    warnings: Array.isArray(result?.warnings) ? result.warnings.slice(0, 30).map(value => String(value).slice(0, 500)) : []
  });
}

function compactEnvelopeRows(rows, limit) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, limit).map(row => ({
    id: String(row?.id || row?.responseId || row?.response_id || "").slice(0, 120),
    responseId: String(row?.responseId || row?.id || row?.response_id || "").slice(0, 120),
    account: String(row?.account || row?.client_account || "").slice(0, 240),
    company: String(row?.company || row?.prospect_company || "").slice(0, 240),
    sdrName: String(row?.sdrName || row?.sdr || "").slice(0, 240),
    qboType: String(row?.qboType || row?.kind || "").slice(0, 80),
    qboAchievementDate: String(row?.qboAchievementDate || row?.bookedDate || "").slice(0, 40),
    actualDate: String(row?.actualDate || row?.qboExecutionDate || "").slice(0, 40)
  }));
}

function compactEnvelopeMetadata(metadata, isDrilldown) {
  if (!metadata || typeof metadata !== "object") return {};
  const keep = {
    result_id: metadata.result_id || "",
    result_shape: metadata.result_shape || "",
    base_result_id: metadata.base_result_id || "",
    originalKind: metadata.originalKind || "",
    originalIntent: metadata.originalIntent || "",
    groupBy: metadata.groupBy || "",
    metrics: Array.isArray(metadata.metrics) ? metadata.metrics.slice(0, 20) : [],
    total: finite(metadata.total),
    meeting: finite(metadata.meeting),
    nda: finite(metadata.nda),
    rfq: finite(metadata.rfq),
    basePopulationCount: finite(metadata.basePopulationCount),
    eligibleRecordCount: finite(metadata.eligibleRecordCount),
    returnedRecordCount: finite(metadata.returnedRecordCount),
    displayedRecordCount: finite(metadata.displayedRecordCount),
    retainedEvidenceCount: finite(metadata.retainedEvidenceCount),
    validation: compactEnvelopeStructured(metadata.validation || metadata.validation_result || null, { maxDepth: 5, maxArray: 30, maxKeys: 50, maxString: 500 }),
    canonical_record_validation: compactEnvelopeStructured(metadata.canonical_record_validation || null, { maxDepth: 5, maxArray: 30, maxKeys: 50, maxString: 500 })
  };
  if (!isDrilldown) {
    keep.byType = compactEnvelopeStructured(metadata.byType || null, { maxDepth: 4, maxArray: 50, maxKeys: 50, maxString: 300 });
    keep.byAccount = compactEnvelopeStructured(metadata.byAccount || null, { maxDepth: 4, maxArray: 50, maxKeys: 50, maxString: 300 });
    keep.bySdr = compactEnvelopeStructured(metadata.bySdr || null, { maxDepth: 4, maxArray: 50, maxKeys: 50, maxString: 300 });
  }
  return keep;
}

function compactEnvelopeStructured(value, options = {}, depth = 0) {
  if (value === null || value === undefined) return null;
  const maxDepth = Number(options.maxDepth ?? 5);
  const maxArray = Number(options.maxArray ?? 40);
  const maxKeys = Number(options.maxKeys ?? 50);
  const maxString = Number(options.maxString ?? 800);
  if (typeof value === "string") return value.slice(0, maxString);
  if (["number", "boolean"].includes(typeof value)) return value;
  if (typeof value !== "object") return String(value).slice(0, maxString);
  if (depth >= maxDepth) return Array.isArray(value) ? [] : {};
  if (Array.isArray(value)) return value.slice(0, maxArray).map(item => compactEnvelopeStructured(item, options, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value).slice(0, maxKeys)) {
    if (item === undefined) continue;
    out[String(key).slice(0, 120)] = compactEnvelopeStructured(item, options, depth + 1);
  }
  return out;
}

function recordCounts(result, ids) {
  const metadata = result?.metadata && typeof result.metadata === "object"
    ? result.metadata
    : result?.businessMetadata && typeof result.businessMetadata === "object"
      ? result.businessMetadata
      : {};
  const returnedRecordCount = finite(metadata.returnedRecordCount, ids.length);
  const eligibleRecordCount = finite(metadata.eligibleRecordCount, metadata.total, returnedRecordCount);
  return {
    basePopulationCount: finite(metadata.basePopulationCount, eligibleRecordCount),
    eligibleRecordCount,
    returnedRecordCount,
    displayedRecordCount: finite(metadata.displayedRecordCount, Array.isArray(result?.rows) ? result.rows.length : returnedRecordCount),
    evidenceCount: finite(metadata.retainedEvidenceCount, ids.length)
  };
}

function finite(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return 0;
}

function answerKey(context, answerId) {
  return `answer:${workspaceId(context)}:${answerId}`;
}
function messageIndexKey(context, channelId, ts, requesterId) {
  return `answer-index:${workspaceId(context)}:${channelId}:${ts}:${requesterId}`;
}
function sharedMessageIndexKey(context, channelId, ts) {
  return `answer-index-shared:${workspaceId(context)}:${channelId}:${ts}`;
}
function workspaceId(context) {
  return String(context?.teamId || context?.team_id || context?.workspaceId || "default-team").trim() || "default-team";
}

async function storeValue(env, key, value, ttlSeconds) {
  if (hasDurableRuntimeState(env)) return writeRuntimeValue(env, key, value, ttlSeconds);
  LOCAL.set(key, { value: deepClone(value), expiresAt: Date.now() + ttlSeconds * 1000 });
  return true;
}
async function loadValue(env, key) {
  if (hasDurableRuntimeState(env)) return readRuntimeValue(env, key);
  const entry = LOCAL.get(key);
  if (!entry || entry.expiresAt <= Date.now()) { LOCAL.delete(key); return null; }
  return deepClone(entry.value);
}

function stableId(prefix, ...parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.map(part => String(part ?? "")).join("|")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return `${prefix}_${(h >>> 0).toString(16).padStart(8, "0")}`;
}
function randomToken() {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random()}`; }
}
function unique(values) { return [...new Set((values || []).filter(Boolean))]; }
function deepClone(value) {
  if (value === undefined) return undefined;
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}
function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}
