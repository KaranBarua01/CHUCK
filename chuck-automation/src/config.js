// ======================================================
// CHUCK AUTOMATION 3.9.99.5 - PHASE 1 COE DATA INFRASTRUCTURE
// ======================================================

export const CHUCK_VERSION = "3.9.99.5";
export const CHUCK_SLACK_DEFAULT_USER_ID = "U0BQ8FXEX0E";

export const PHASE_1_STATUS = "FREEZE_CANDIDATE";
export const PHASE_1_BASELINE_VERSION = CHUCK_VERSION;

export const CHUCK_PHASE = Object.freeze({
  number: 1,
  name: "Structural Architecture - Audience Features, Conversation, Data and Universal Boundaries",
  status: "Phase 1 COE Data Infrastructure + Cleaner Removal Gate - 3.9.99.5",
  acceptance: "3.9.99.5 preserves the 3.9.99 architecture, 3.9.99.2 routing stabilization, and 3.9.99.3 Mapping Admin write guarantees while adding the final Cleaner removal gate, preview/confirm COE data operations with Outreach-only password authorization, COE_Reuse, Outreach_Update, Bridge_To_COE_Master, candidate-only indexed lookups, 10K/1K batching, write-budget protection and audit DMs. Existing Cleaner transformation rules remain unchanged before the removal gate. CHUCK_DATA_DB remains Chuck's D1 operational mapping/QBO authority; Cleaner/Bridge data operations run through the DATA_ENGINE service binding to chuck-data-engine."
});
export const BRIDGE_CHANNEL_ID = "C0BH0D13GQK";
export const ADMIN_CHANNEL_ID = "C0BH0D13GQK";

export const QFR_DEFAULTS = Object.freeze({
  siteId:
    "insidejobsales.sharepoint.com,97adca1c-6c11-4c1f-b694-3c62b0a996d3,8b36c311-a837-49f5-b9c7-bb3723793292",
  filePath:
    "1_General/QBO Form Results.xlsx",
  tableName:
    "tbl_QBO_Form_Results",
  timezone:
    "America/Chicago",
  currentTeamLeadName:
    "Pranil P",
  slotMinutes:
    30,
  maxMeetingsPerSlot:
    3,
  businessStartMinutes:
    9 * 60,
  businessEndMinutes:
    17 * 60,
  cacheCheckSeconds:
    30,
  cacheTtlSeconds:
    3600,
  conversationTtlSeconds:
    6 * 60 * 60,
  aiModel:
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  aiEnabled:
    true,
  maxEvidenceRows:
    25,
  intelligenceMaxReplans:
    1,
  intelligenceMaxDataRows:
    10000,
  intelligenceMaxPipelines:
    8,
  intelligenceMaxToolCalls:
    6
});

export function getQfrConfig(env = {}) {
  return {
    siteId:
      clean(env.QFR_SITE_ID) ||
      QFR_DEFAULTS.siteId,

    filePath:
      clean(env.QFR_FILE_PATH) ||
      QFR_DEFAULTS.filePath,

    tableName:
      clean(env.QFR_TABLE_NAME) ||
      QFR_DEFAULTS.tableName,

    timezone:
      clean(env.CHUCK_DEFAULT_TIMEZONE) ||
      clean(env.QFR_DEFAULT_TIMEZONE) ||
      QFR_DEFAULTS.timezone,

    currentTeamLeadName:
      clean(env.CHUCK_CURRENT_TEAM_LEAD) ||
      QFR_DEFAULTS.currentTeamLeadName,

    slotMinutes:
      positiveInteger(
        env.QFR_SLOT_MINUTES,
        QFR_DEFAULTS.slotMinutes
      ),

    maxMeetingsPerSlot:
      positiveInteger(
        env.QFR_MAX_MEETINGS_PER_SLOT,
        QFR_DEFAULTS.maxMeetingsPerSlot
      ),

    businessStartMinutes:
      parseClockOrDefault(
        env.QFR_DEFAULT_BUSINESS_START,
        QFR_DEFAULTS.businessStartMinutes
      ),

    businessEndMinutes:
      parseClockOrDefault(
        env.QFR_DEFAULT_BUSINESS_END,
        QFR_DEFAULTS.businessEndMinutes
      ),

    cacheCheckSeconds:
      positiveInteger(
        env.QFR_CACHE_CHECK_SECONDS,
        QFR_DEFAULTS.cacheCheckSeconds
      ),

    cacheTtlSeconds:
      positiveInteger(
        env.QFR_CACHE_TTL_SECONDS,
        QFR_DEFAULTS.cacheTtlSeconds
      ),

    conversationTtlSeconds:
      positiveInteger(
        env.CHUCK_CONVERSATION_TTL_SECONDS,
        QFR_DEFAULTS.conversationTtlSeconds
      ),

    maxEvidenceRows:
      positiveInteger(
        env.CHUCK_MAX_EVIDENCE_ROWS,
        QFR_DEFAULTS.maxEvidenceRows
      ),

    aiEnabled:
      parseBoolean(
        env.CHUCK_AI_ENABLED,
        QFR_DEFAULTS.aiEnabled
      ),

    aiModel:
      clean(env.CHUCK_AI_MODEL) ||
      QFR_DEFAULTS.aiModel,

    intelligenceMaxReplans:
      nonNegativeInteger(
        env.CHUCK_INTELLIGENCE_MAX_REPLANS,
        QFR_DEFAULTS.intelligenceMaxReplans
      ),

    intelligenceMaxDataRows:
      positiveInteger(
        env.CHUCK_INTELLIGENCE_MAX_DATA_ROWS,
        QFR_DEFAULTS.intelligenceMaxDataRows
      ),

    intelligenceMaxPipelines:
      positiveInteger(
        env.CHUCK_INTELLIGENCE_MAX_PIPELINES,
        QFR_DEFAULTS.intelligenceMaxPipelines
      ),

    intelligenceMaxToolCalls:
      positiveInteger(
        env.CHUCK_INTELLIGENCE_MAX_TOOL_CALLS,
        QFR_DEFAULTS.intelligenceMaxToolCalls
      ),

    // Capacity is based on booked meetings, not QBO approval.
    // An unapproved meeting can still occupy an operational slot.
    approvedOnlyForCapacity:
      parseBoolean(
        env.QFR_CAPACITY_APPROVED_ONLY,
        false
      )
  };
}

export function clean(value) {
  return String(value ?? "").trim();
}

export function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : fallback;
}

export function nonNegativeInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : fallback;
}

export function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const normalized = String(value).trim().toLowerCase();

  if (["true", "1", "yes", "y", "on"].includes(normalized)) {
    return true;
  }

  if (["false", "0", "no", "n", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

function parseClockOrDefault(value, fallback) {
  const text = clean(value).toLowerCase();
  if (!text) return fallback;

  const match = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return fallback;

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = match[3]?.toLowerCase();

  if (minute < 0 || minute > 59) return fallback;

  if (meridiem) {
    if (hour < 1 || hour > 12) return fallback;
    if (hour === 12) hour = 0;
    if (meridiem === "pm") hour += 12;
  }

  if (hour < 0 || hour > 23) return fallback;
  return hour * 60 + minute;
}
