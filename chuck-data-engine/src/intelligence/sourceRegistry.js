// ======================================================
// CHUCK 3.9.6 - APPROVED ANALYTICAL SOURCE REGISTRY
// ======================================================
// This is intentionally declarative. The planner may select from this list,
// but may never invent a source, write capability, or join key.
// ======================================================

export const SOURCE_REGISTRY = Object.freeze({
  qfr_meetings: Object.freeze({
    source_id: "qfr_meetings",
    authority: "CHUCK_DATA_DB D1 operational truth",
    description: "Normalized QBO Form meeting records.",
    supported_entities: ["meeting", "account", "prospect", "person", "rating", "outcome"],
    supported_fields: [
      "response_id", "account", "prospect_company", "prospect_domain",
      "sdr", "sdr_slack_id", "coe", "coe_slack_id", "atl", "atl_slack_id",
      "tl", "tl_slack_id", "apm", "apm_slack_id",
      "booked_date", "actual_date", "meeting_time_minutes", "timezone",
      "sdr_rating", "tl_rating", "call_summary", "commodity", "material",
      "manufacturing_process", "part_requirement", "volume", "urgency",
      "approved", "event_status", "verdict", "meeting_outcome", "via",
      "signal_level", "positive_signals", "negative_signals", "tags"
    ],
    freshness: "qfr refresh -> CHUCK_DATA_DB.qbo_records",
    capability: "read",
    permissions: "D1 operational read-only",
    join_keys: ["response_id", "account"]
  }),

  qfr_qbos: Object.freeze({
    source_id: "qfr_qbos",
    authority: "CHUCK_DATA_DB D1 operational truth",
    description: "Canonical eligible QBO set: Approved Meeting QBOs + NDA + RFQ.",
    supported_entities: ["qbo", "account", "prospect", "person"],
    supported_fields: [
      "response_id", "qbo_type", "account", "prospect_company", "prospect_domain",
      "sdr", "sdr_slack_id", "coe", "coe_slack_id", "apm", "apm_slack_id",
      "booked_date", "actual_date", "via", "approved"
    ],
    freshness: "qfr refresh -> CHUCK_DATA_DB.qbo_records",
    capability: "read",
    permissions: "D1 operational read-only",
    join_keys: ["response_id", "account"]
  }),

  organization: Object.freeze({
    source_id: "organization",
    authority: "CHUCK_DATA_DB D1 mapping tables / Canonical Identity Graph",
    description: "Approved employee identity, reporting and account-ownership mapping.",
    supported_entities: ["person", "account", "ownership"],
    supported_fields: [
      "person", "slack_id", "roles", "account", "coe", "apm", "atl", "tl", "sdr"
    ],
    freshness: "D1 mapping admin state",
    capability: "read",
    permissions: "Mapping read-only",
    join_keys: ["slack_id", "person", "account"]
  }),

  client_documents: Object.freeze({
    source_id: "client_documents",
    authority: "Approved client document registry / Google Drive",
    description: "Line cards, capabilities and approved client documents.",
    supported_entities: ["client_document"],
    supported_fields: ["client", "document_name", "document_type", "document_ref"],
    freshness: "Drive inventory/cache",
    capability: "read",
    permissions: "Approved document read only",
    join_keys: ["client"],
    executor_status: "metadata-only"
  }),

  circleback: Object.freeze({
    source_id: "circleback",
    authority: "Future approved Circleback integration",
    description: "Post-meeting transcript/outcome evidence. Registry entry only until wired.",
    supported_entities: ["meeting_transcript", "meeting_outcome_evidence"],
    supported_fields: ["response_id", "meeting_notes", "transcript", "outcome_evidence"],
    freshness: "unavailable",
    capability: "read",
    permissions: "not-configured",
    join_keys: ["response_id"],
    executor_status: "unavailable"
  })
});

export function getSourceDefinition(sourceId) {
  return SOURCE_REGISTRY[String(sourceId || "")] || null;
}

export function listExecutableSources() {
  return Object.values(SOURCE_REGISTRY)
    .filter(source => !source.executor_status || source.executor_status === "available")
    .map(source => source.source_id);
}

export function isSourceExecutable(sourceId) {
  const source = getSourceDefinition(sourceId);
  return Boolean(source && (!source.executor_status || source.executor_status === "available"));
}

export function sourceSupportsField(sourceId, field) {
  const source = getSourceDefinition(sourceId);
  return Boolean(source?.supported_fields?.includes(String(field || "")));
}
