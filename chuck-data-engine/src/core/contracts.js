// ======================================================
// CHUCK 3.9.1 - CANONICAL REQUEST / RESULT CONTRACTS
// ======================================================
// One normalized interpretation is shared by diagnostics, learning, human
// rendering metadata and machine consumers. This layer never recalculates
// business metrics; it describes what the deterministic engines decided.
// ======================================================

import { extractExplicitAccountCandidate } from "../identity/accountRegistry.js";
import { extractPortfolioOwnerValue, findRoleNamesInText, resolveRolePersonReference, resolvePortfolioOwnerReference } from "../identity/actorContext.js";
import { captureRequiredFilters, captureRequiredConstraints, filterToContract } from "./filterSafety.js";
import { compileRoleFreePersonConstraint } from "../identity/personSemantics.js";
import { resolveExplicitEntitiesFromRequest } from "../identity/entityResolver.js";
import { buildSemanticContract, semanticContractFailureMessage } from "./semanticContract.js";

const BUSINESS_ROLE_KEYS = Object.freeze({ COE: "coe", APM: "apm", TL: "tl", ATL: "atl" });

export function ensureRequestId(context = {}) {
  if (context.requestId) return context.requestId;
  const channel = clean(context.channelId || context.channel || "unknown");
  const ts = clean(context.eventTs || context.ts || context.messageTs || context.rawEvent?.ts || Date.now());
  const actor = clean(context.actorId || context.userId || "unknown");
  context.requestId = `slack:${channel}:${ts}:${actor}`;
  return context.requestId;
}

export function enforceRequestSafety(context, plan, snapshot) {
  const safePlan = { ...(plan || {}) };
  safePlan.unresolvedConstraints = [...(plan?.unresolvedConstraints || [])];
  safePlan.assumptions = [...(plan?.assumptions || [])];

  if (safePlan?.period?.invalid) {
    safePlan.unresolvedConstraints.push({ type: "period", value: safePlan.period.rawText || safePlan.period.label, reason: safePlan.period.error || "invalid" });
    safePlan.clarification = safePlan.clarification || {
      field: "period",
      message: `${safePlan.period.error || "I couldn't resolve that date."} I did not run a broader date query.`
    };
  }

  const semanticText = context?.text || context?.activeInstruction || context?.sanitizedRawText || safePlan.question || "";
  const transformSource = String(safePlan?.conversationMeta?.source || "");
  const transformOnly = safePlan?.conversationMeta?.operation === "transform_active" &&
    ["analysis-transform", "period-transform", "metric-transform"].includes(transformSource);
  const entitySafetyText = transformOnly ? "" : semanticText;
  const constraintContext = transformOnly
    ? { ...context, text: "", activeInstruction: "", canonicalHumanText: "" }
    : context;

  const portfolioOwnerValue = extractPortfolioOwnerValue(entitySafetyText);
  const explicitEntityList = portfolioOwnerValue
    ? { explicit: false, parts: [], resolutions: [] }
    : resolveExplicitEntitiesFromRequest(entitySafetyText, snapshot);
  const hasExplicitEntityList = explicitEntityList.explicit && explicitEntityList.parts.length > 1;
  if (hasExplicitEntityList) {
    const unresolved = explicitEntityList.resolutions
      .map((resolution, index) => ({ resolution, raw: explicitEntityList.parts[index] }))
      .filter(item => item.resolution?.status !== "MATCHED");
    if (unresolved.length) {
      const first = unresolved[0];
      const candidateNames = (first.resolution?.candidates || [])
        .map(item => typeof item === "string" ? item : item?.canonical_name || item?.canonical || "")
        .filter(Boolean);
      safePlan.unresolvedConstraints.push({ type: "entity", value: first.raw, reason: first.resolution?.status || "NOT_FOUND", candidates: candidateNames });
      safePlan.clarification = safePlan.clarification || {
        field: "entity",
        message: candidateNames.length
          ? `Which one did you mean for '${first.raw}' — ${candidateNames.join(" / ")}?`
          : `I couldn't match '${first.raw}' to a known person or account. Which person or account did you mean?`
      };
    } else {
      const listAccounts = explicitEntityList.resolutions.filter(item => item.kind === "account").map(item => item.canonical);
      const listPeople = explicitEntityList.resolutions.filter(item => item.kind === "person").map(item => item.canonical);
      if (listAccounts.length && !listPeople.length) safePlan.accounts = [...new Set(listAccounts)];
      if (listPeople.length && !listAccounts.length) safePlan.people = [...new Set(listPeople)];
    }
  }

  const explicitAccount = (hasExplicitEntityList || portfolioOwnerValue)
    ? { explicit: false, resolution: null }
    : extractExplicitAccountCandidate(entitySafetyText, snapshot);
  if (explicitAccount.explicit) {
    if (!explicitAccount.resolution.matched) {
      safePlan.unresolvedConstraints.push({
        type: "account",
        value: explicitAccount.phrase,
        reason: "unresolved",
        suggestions: explicitAccount.resolution.suggestions || []
      });
      const suggestions = explicitAccount.resolution.suggestions?.length
        ? ` Did you mean ${explicitAccount.resolution.suggestions.join(" / ")}?`
        : "";
      safePlan.clarification = safePlan.clarification || {
        field: "account",
        message: `I couldn't resolve '${explicitAccount.phrase}' to an active InsideJob account.${suggestions} I did not run an unfiltered query.`
      };
    } else if (!safePlan.clarification) {
      const account = explicitAccount.resolution.account;
      if (!(safePlan.accounts || []).includes(account)) {
        safePlan.accounts = [account];
      }
    }
  }

  const roleConstraint = explicitRoleConstraint(entitySafetyText);
  if (roleConstraint) {
    const ownerResolution = resolveRolePersonReference(entitySafetyText, snapshot, roleConstraint.role);
    const resolved = ownerResolution.status === "MATCHED" ? [ownerResolution.canonical] : [];
    if (!resolved.length) {
      const reason = ownerResolution.status === "AMBIGUOUS" ? "ambiguous" : ownerResolution.status === "IDENTITY_CONFLICT" ? "identity_mapping_conflict" : ownerResolution.status === "INVALID_INPUT" ? "invalid_input" : "unresolved";
      safePlan.unresolvedConstraints.push({ type: "owner", role: roleConstraint.role, value: roleConstraint.value, reason, candidates: ownerResolution.candidates || [] });
      const candidateText = ownerResolution.candidates?.length ? ` Candidates: ${ownerResolution.candidates.join(" / ")}.` : "";
      safePlan.clarification = safePlan.clarification || {
        field: "owner",
        message: ownerResolution.status === "INVALID_INPUT"
          ? `I couldn't safely parse the ${roleConstraint.role} value '${roleConstraint.value}'. I did not run a broader query.`
          : ownerResolution.status === "IDENTITY_CONFLICT"
            ? `I found an IDENTITY_MAPPING_CONFLICT for ${roleConstraint.role} '${roleConstraint.value}'. I did not choose a conflicting human identity.`
            : ownerResolution.status === "AMBIGUOUS"
              ? `I found more than one mapped ${roleConstraint.role} matching '${roleConstraint.value}'.${candidateText} I did not choose one automatically.`
              : `I couldn't resolve ${roleConstraint.role} '${roleConstraint.value}' to a mapped ${roleConstraint.role} identity. I did not remove that owner filter.`
      };
    } else if (safePlan.analysis?.ownerFilters) {
      const key = BUSINESS_ROLE_KEYS[roleConstraint.role];
      safePlan.analysis = {
        ...safePlan.analysis,
        ownerFilters: {
          ...safePlan.analysis.ownerFilters,
          [key]: resolved
        }
      };
      if (!/\bSDR(?:\s+(?:is|=|:))\b/i.test(semanticText)) {
        safePlan.people = [];
      }
    }
  }

  // Portfolio-owner language (e.g. "accounts owned by Karan B") is a
  // material constraint. Resolve it across authoritative account-owning roles
  // and never let an unresolved owner silently broaden to every account.
  if (!roleConstraint) {
    const portfolioOwner = resolvePortfolioOwnerReference(entitySafetyText, snapshot);
    if (portfolioOwner.status !== "NONE") {
      if (portfolioOwner.status === "MATCHED") {
        if (safePlan.analysis?.ownerFilters) {
          const key = portfolioOwner.role === "APM" ? "apm" : "coe";
          safePlan.analysis = {
            ...safePlan.analysis,
            ownerFilters: { ...safePlan.analysis.ownerFilters, [key]: [portfolioOwner.canonical] }
          };
        }
        safePlan.people = [];
      } else {
        const reason = portfolioOwner.status === "AMBIGUOUS" ? "ambiguous" : portfolioOwner.status === "INVALID_INPUT" ? "invalid_input" : "unresolved";
        safePlan.unresolvedConstraints.push({
          type: "owner", role: "PORTFOLIO_OWNER", value: portfolioOwner.value, reason, candidates: portfolioOwner.candidates || []
        });
        const candidateText = portfolioOwner.candidates?.length ? ` Candidates: ${portfolioOwner.candidates.join(" / ")}.` : "";
        safePlan.clarification = safePlan.clarification || {
          field: "owner",
          message: portfolioOwner.status === "AMBIGUOUS"
            ? `I found more than one account owner matching '${portfolioOwner.value}'.${candidateText} I did not choose one automatically.`
            : portfolioOwner.status === "INVALID_INPUT"
              ? `I couldn't safely parse the account owner '${portfolioOwner.value}'. I did not run a broader query.`
              : `I couldn't resolve account owner '${portfolioOwner.value}' to a mapped COE/APM identity. I did not remove that owner filter.`
        };
      }
    }
  }

  // Role-free human references (for example "QBOs for Karan B") resolve as
  // PERSON first, then BUSINESS ROLE. They must never remain an executable
  // generic `person` filter unless the selected role is actually SDR.
  const inheritedPeriodOnlyContinuation = isInheritedPeriodOnlyContinuation(context, safePlan, semanticText);
  if (!hasExplicitEntityList && !roleConstraint && !explicitAccount.resolution?.matched && !(safePlan.accounts || []).length && !inheritedPeriodOnlyContinuation) {
    const compiledPerson = compileRoleFreePersonConstraint(safePlan, entitySafetyText, snapshot);
    safePlan.personResolution = compiledPerson.resolution || safePlan.personResolution || null;
    if (compiledPerson.applied || compiledPerson.plan !== safePlan) {
      Object.assign(safePlan, compiledPerson.plan);
      safePlan.personResolution = compiledPerson.resolution || safePlan.personResolution || null;
    }
  }

  safePlan.requiredConstraints = captureRequiredConstraints(constraintContext, safePlan, snapshot);
  const unresolvedRequired = safePlan.requiredConstraints.find(item => item.required && !["MATCHED", "SENTINEL"].includes(String(item.resolution_status || "").toUpperCase()));
  if (unresolvedRequired) {
    const candidateNames = (unresolvedRequired.candidates || [])
      .map(item => typeof item === "string" ? item : item?.canonical_name || item?.canonical || item?.account || "")
      .filter(Boolean);
    const suggested = unresolvedRequired.suggested_candidate || (candidateNames.length === 1
      ? { canonical: candidateNames[0], entity_type: String(unresolvedRequired.semantic_type || "").toLowerCase().includes("account") ? "account" : "person" }
      : null);
    safePlan.unresolvedConstraints.push({
      type: unresolvedRequired.semantic_type,
      value: unresolvedRequired.raw_text,
      reason: unresolvedRequired.resolution_status,
      constraint_id: unresolvedRequired.id,
      confidence: Number(unresolvedRequired.confidence || 0)
    });
    safePlan.clarification = safePlan.clarification || (suggested?.canonical
      ? {
          field: "entityConfirmation",
          message: `Did you mean ${suggested.canonical}?`,
          entitySuggestion: {
            raw: unresolvedRequired.raw_text,
            canonical: suggested.canonical,
            entity_type: suggested.entity_type || "",
            role: unresolvedRequired.role || ""
          }
        }
      : {
          field: "entity",
          message: candidateNames.length
            ? `Which one did you mean — ${candidateNames.join(" / ")}?`
            : `I couldn't match '${unresolvedRequired.raw_text}' to a known person or account. Which person or account did you mean?`
        });
  }
  safePlan.requiredFilters = captureRequiredFilters(context, safePlan, snapshot);

  // 3.9.9.5: entity fail-closed safety is necessary but not sufficient.
  // Preserve explicit period / metric / grouping / threshold / minimum sample /
  // status / QBO-type semantics too, and compare the human request against the
  // compiled plan before any deterministic business engine executes.
  const semanticContractText = transformOnly
    ? semanticValidationTextForTransform(safePlan, semanticText)
    : semanticText;
  safePlan.semanticContract = buildSemanticContract(semanticContractText, safePlan, {
    timeZone: safePlan.displayTimeZone || safePlan?.timeWindow?.displayTimeZone
  });
  if (transformOnly) safePlan.semanticContract.transformation_raw_text = semanticText;
  if (!safePlan.semanticContract.ok) {
    safePlan.unresolvedConstraints.push(...safePlan.semanticContract.unboundConstraints.map(item => ({
      type: `semantic_${String(item.kind || "constraint").replace(/\s+/g, "_")}`,
      value: item.expected,
      reason: "explicit_semantic_constraint_unbound"
    })));
    safePlan.clarification = safePlan.clarification || {
      field: "semanticContract",
      message: semanticContractFailureMessage(safePlan.semanticContract)
    };
  }

  safePlan.requestContract = buildCanonicalRequest(context, safePlan);
  return safePlan;
}

export function buildCanonicalRequest(context, plan = {}) {
  const filters = [];
  for (const value of plan.accounts || []) filters.push(filter("account", value, "explicit", false));
  for (const value of plan.people || []) filters.push(filter("person", value, "explicit", false));
  for (const value of plan.statuses || []) filters.push(filter("status", value, "explicit", false));
  for (const value of plan.qboTypes || []) filters.push(filter("qbo_type", value, "explicit", false));

  for (const [role, key] of Object.entries(BUSINESS_ROLE_KEYS)) {
    for (const value of plan?.analysis?.ownerFilters?.[key] || []) {
      filters.push(filter(`${role.toLowerCase()}_owner`, value, "explicit", false));
    }
  }

  if (plan.actorScope?.kind && plan.actorScope.kind !== "none") {
    for (const value of plan.actorScope.accounts || []) filters.push(filter("account", value, "actor-relative", false));
    for (const value of plan.actorScope.people || []) filters.push(filter("person", value, "actor-relative", false));
  }

  for (const required of plan?.requiredFilters || []) {
    const contract = filterToContract(required);
    const existing = filters.find(item => item.field === contract.field && clean(item.value).toLowerCase() === clean(contract.value).toLowerCase());
    if (existing) Object.assign(existing, contract, { required: true });
    else filters.push(contract);
  }

  return {
    request_id: ensureRequestId(context),
    requester: {
      slack_id: clean(context?.actorId || context?.userId),
      canonical_person_id: clean(plan?.actorContext?.memberId),
      roles: plan?.actorContext?.roles || []
    },
    raw_text: clean(context?.text || context?.activeInstruction || plan.question),
    canonical_human_text: clean(context?.canonicalHumanText || context?.sanitizedRawText || context?.text || plan.question),
    discarded_context: clean(context?.discardedContext || ""),
    raw_transport_text: clean(context?.rawText || "") !== clean(context?.sanitizedRawText || context?.text || plan.question)
      ? clean(context?.rawText || "")
      : "",
    intent: {
      canonical_intent: clean(plan.intent || "unknown"),
      confidence: Number(plan.confidence || 0)
    },
    entities: {
      accounts: plan.accounts || [],
      people: unique([...(plan.people || []), ...(plan?.personResolution?.canonical_name ? [plan.personResolution.canonical_name] : [])]),
      response_ids: plan.selectedRecordIds || [],
      companies: []
    },
    period: {
      raw_text: clean(plan?.period?.rawText || plan?.period?.label),
      start: clean(plan?.period?.startDate),
      end: clean(plan?.period?.endDate),
      timezone: clean(plan.displayTimeZone || plan?.timeWindow?.displayTimeZone),
      basis: clean(plan.dateBasis),
      confidence: plan?.period?.invalid ? 0 : 1
    },
    metrics: plan?.analysis?.metrics || [],
    group_by: plan?.analysis?.groupBy ? [plan.analysis.groupBy] : [],
    filters,
    required_constraints: (plan?.requiredConstraints || []).map(item => ({ ...item })),
    semantic_contract: plan?.semanticContract ? {
      version: plan.semanticContract.version,
      explicitConstraintCount: plan.semanticContract.explicitConstraintCount,
      boundConstraintCount: plan.semanticContract.boundConstraintCount,
      constraintCoverage: plan.semanticContract.constraintCoverage,
      unboundConstraints: plan.semanticContract.unboundConstraints,
      constraints: plan.semanticContract.constraints
    } : null,
    source_authority: sourceAuthorityForIntent(plan.intent),
    unresolved_constraints: plan.unresolvedConstraints || [],
    assumptions: plan.assumptions || []
  };
}

export function buildCanonicalResult(plan = {}, result = {}, snapshot = {}) {
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const recordIds = unique([
    ...(result?.recordIds || []),
    ...rows.flatMap(row => [row?.responseId, row?.recordId, row?.id]).filter(Boolean)
  ].map(clean).filter(Boolean));

  return {
    request_id: clean(plan?.requestContract?.request_id),
    interpretation: {
      intent: clean(plan.intent),
      entities: plan?.requestContract?.entities || { accounts: [], people: [], response_ids: [], companies: [] },
      period: plan?.requestContract?.period || {},
      date_basis: clean(plan.dateBasis),
      filters: plan?.requestContract?.filters || [],
      source: plan?.requestContract?.source_authority || sourceAuthorityForIntent(plan.intent)
    },
    records: rows,
    aggregates: result?.metadata?.aggregates || result?.aggregates || {},
    warnings: result?.warnings || [],
    data_quality: result?.dataQuality || result?.metadata?.dataQuality || {},
    lineage: {
      source: plan?.requestContract?.source_authority || sourceAuthorityForIntent(plan.intent),
      cache_timestamp: clean(snapshot?.loadedAt || snapshot?.cacheTimestamp || snapshot?.metadata?.loadedAt),
      record_ids: recordIds
    }
  };
}

export function sourceAuthorityForIntent(intent) {
  if (["slot_search"].includes(intent)) return "CHUCK_DATA_DB D1 operational truth + deterministic slot rules";
  if (["organization_lookup"].includes(intent)) return "CHUCK_DATA_DB D1 mapping authority + Canonical Identity & Organization Graph";
  if (intent === "ad_hoc_analysis") return "Chuck Intelligence Core approved source registry";
  if (["qbo_summary", "qbo_compare", "meeting_search", "meeting_signal_search", "rating_insight", "universal_analysis", "temporal_lookup", "account_insight", "sdr_insight", "period_brief", "call_insight", "management_brief", "data_quality"].includes(intent)) {
    return "CHUCK_DATA_DB D1 operational truth (QFR-synced)";
  }
  return "Feature-specific approved source";
}


function isInheritedPeriodOnlyContinuation(context, plan, text) {
  if (String(plan?.conversationMeta?.source || "") !== "period-transform") return false;
  if (!(plan?.people?.length || plan?.accounts?.length)) return false;
  const value = String(text || "").trim();
  if (!value) return false;
  // This is deliberately narrow: it protects only a period-only continuation
  // that Conversation Engine has already classified as a period transform.
  // Entity pivots/corrections continue through the normal resolver path.
  return /^(?:(?:this|last|previous|next)\s+(?:day|week|month)|today|tomorrow|yesterday|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?)(?:\s+instead)?[?.!]*$/i.test(value);
}

function semanticValidationTextForTransform(plan, rawText) {
  const source = String(plan?.conversationMeta?.source || "");
  if (source !== "analysis-transform") return rawText;

  const group = semanticGroupLabel(plan?.analysis?.groupBy);
  const metric = semanticMetricLabel(plan?.analysis?.metrics || []);
  if (group && metric) return `Rank ${group} by ${metric}`;
  if (group) return `Group by ${group}`;
  if (metric) return metric;
  return rawText;
}

function semanticGroupLabel(value) {
  const key = String(value || "").toLowerCase();
  return ({
    sdr: "SDRs",
    account: "accounts",
    coe: "COE owners",
    coe_owner: "COE owners",
    apm: "APM owners",
    apm_owner: "APM owners",
    atl: "ATLs",
    tl: "Team Leads",
    team_lead: "Team Leads",
    status: "status",
    month: "month",
    week: "week",
    day: "day"
  })[key] || "";
}

function semanticMetricLabel(metrics = []) {
  const set = new Set((metrics || []).map(value => String(value || "").toLowerCase()));
  if (set.has("qbo_total")) return "QBOs";
  if (set.has("avg_tl_rating")) return "TL Rating";
  if (set.has("avg_sdr_rating")) return "SDR Rating";
  if (set.has("meetings_aligned") || set.has("meetings")) return "meetings";
  if (set.has("show_rate")) return "show rate";
  return "";
}

function explicitRoleConstraint(text) {
  const match = String(text || "").match(/\b(COE|APM|ATL|TL)(?:\s+owner)?\s*(?:is|=|:)\s*([^,;?]+?)(?=\s+(?:in|for|during|this|last|previous|next|where|with|by(?:\s+(?:account|sdr|coe|apm|atl|tl|slot|month|week|day))?|group(?:ed)?\s+by|on|from|between|after|before|including|excluding|having|whose|and\s+(?:COE|APM|ATL|TL|SDR)\b)\b|[,;?.]|$)/i);
  if (!match) return null;
  return { role: match[1].toUpperCase(), value: clean(match[2]) };
}

function filter(type, value, provenance, required = false) {
  return {
    type,
    field: type,
    operator: "eq",
    value,
    provenance,
    source: provenance === "actor-relative" ? "actor-relative" : "compiled_plan",
    required: Boolean(required)
  };
}

function unique(values) {
  return [...new Set(values)];
}

function clean(value) {
  return String(value ?? "").trim();
}
