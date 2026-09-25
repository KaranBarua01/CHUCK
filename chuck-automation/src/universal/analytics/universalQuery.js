// ======================================================
// CHUCK 3.3.0-alpha.2.5.2 - UNIVERSAL ANALYSIS LANGUAGE
// ======================================================
// Parses deterministic analytical dimensions from natural business language.
// The model may classify unfamiliar wording later, but arithmetic and scope
// stay deterministic.
// ======================================================

import {
  findRoleNamesInText,
  resolvePortfolioOwnerReference,
  hasAccountPortfolioReference,
  hasSelfReference,
  hasTeamReference
} from "../identity/actorContext.js";

export const UNIVERSAL_METRICS = Object.freeze({
  qbo_total: "QBOs",
  meeting_qbo: "Meeting QBOs",
  nda: "NDAs",
  rfq: "RFQs",
  meetings_aligned: "Meetings aligned",
  meetings_booked: "Meetings booked",
  avg_sdr_rating: "Avg SDR Rating",
  avg_tl_rating: "Avg TL Rating",
  show_count: "Shows",
  no_show_count: "No Shows",
  show_rate: "Show Rate",
  rescheduled_count: "Rescheduled",
  cancelled_count: "Cancelled",
  accepted_count: "Accepted",
  high_signal_count: "High-signal meetings",
  medium_signal_count: "Medium-signal meetings",
  qbo_pace: "QBO pace/day"
});

export const GROUP_LABELS = Object.freeze({
  sdr: "SDR",
  account: "Account",
  coe_owner: "COE Owner",
  apm_owner: "APM Owner",
  team_lead: "Team Lead",
  atl: "ATL",
  company: "Company",
  day: "Day",
  week: "Week",
  month: "Month",
  slot: "Slot",
  outcome: "Outcome"
});

export function isDeterministicUniversalAnalysisRequest(text) {
  const lower = normalize(text);
  if (!lower) return false;

  // Preserve specialized Intelligence Core analyses that intentionally operate
  // on missing-rating distributions, relationships/correlation, or quality.
  // 3.9.9.6 only redirects requests whose semantics are already fully
  // representable by the deterministic Universal Analysis grammar.
  if (/\b(?:missing|without|lack(?:ing)?|completeness|coverage)\b.{0,30}\bratings?\b|\bratings?\b.{0,30}\b(?:missing|without|lack(?:ing)?|completeness|coverage)\b/i.test(lower)) return false;
  if (/\b(?:relationship|correlat|caus|quality|median|outliers?|unusual|gap|gaps|difference|differences|spread|join|joins|unique\s+bookings?)\b/i.test(lower)) return false;

  const metric = /\b(?:qbos?|qualified\s+business\s+opportunit(?:y|ies)|meetings?|show\s*rate|ratings?|signals?)\b/i.test(lower);
  if (!metric) return false;

  const groupedPopulation = /\b(?:all|every|each)\s+(?:mapped\s+)?(?:sdrs?|accounts?|clients?|coe(?:\s+owners?)?|apm(?:\s+owners?)?|atls?|tls?|team\s+leads?|companies?)\b/i.test(lower) ||
    /\b(?:by|per|group(?:ed)?\s+by|break(?:\s+it|\s+that)?\s+down\s+by|breakdown\s+by)\s+(?:sdrs?|accounts?|clients?|coe(?:\s+owners?)?|apm(?:\s+owners?)?|atls?|tls?|team\s+leads?|companies?|days?|weeks?|months?|slots?|outcomes?|verdicts?)\b/i.test(lower);
  const selectionPopulation = /^(?:which|what)\s+(?:sdrs?|accounts?|clients?|coe(?:\s+owners?)?|apm(?:\s+owners?)?|atls?|tls?|team\s+leads?)\b/i.test(lower);
  const rankingPopulation = /\b(?:rank|ranking|top|bottom|highest|lowest|best|worst|most|fewest|least)\b.{0,45}\b(?:sdrs?|accounts?|clients?|coe(?:\s+owners?)?|apms?(?:\s+owners?)?|atls?|tls?|team\s+leads?)\b|\b(?:sdrs?|accounts?|clients?|coe(?:\s+owners?)?|apms?(?:\s+owners?)?|atls?|tls?|team\s+leads?)\b.{0,45}\b(?:most|fewest|least|highest|lowest|best|worst)\b/i.test(lower);
  const thresholdPopulation = /\b(?:above|below|over|under|at\s+least|at\s+most|minimum|maximum|or\s+higher|or\s+lower)\b/i.test(lower) &&
    /\b(?:sdrs?|accounts?|clients?|coe|apm|atls?|tls?|team\s+leads?)\b/i.test(lower);
  const genericGroupedRatings = isGenericGroupedRatingLanguage(lower);
  const possessiveOwnerZeroPortfolio =
    /\b[a-z][a-z .'-]{1,60}s\s+(?:accounts?|portfolio|clients?)\b/i.test(lower) &&
    (/(?:\bzero\b|\bno\b)[-\s]*qbos?\b/i.test(lower) || /\bwithout\s+(?:any\s+)?qbos?\b/i.test(lower));

  return groupedPopulation || selectionPopulation || rankingPopulation || thresholdPopulation || genericGroupedRatings || possessiveOwnerZeroPortfolio;
}

export function looksLikeUniversalAnalysis(text) {
  const lower = normalize(text);
  if (!lower) return false;

  const dimensions = /\b(?:all|each|every|by|per|rank|ranking|top|bottom|highest|lowest|best|better|worst)\b.{0,45}\b(?:sdrs?|accounts?|coe|apms?|owners?|team leads?|tls?|atls?|companies?|days?|weeks?|months?|slots?)\b|\b(?:account|sdr|coe|apm|owner|team lead|tl|atl|slot)[ -]?wise\b/i;
  const ownerAnalytics = /\b(?:coe|apm)\s+(?:owner|owners|team)?\b.*\b(?:qbos?|meetings?|ratings?|signals?|performance|accounts?)\b|\b(?:qbos?|meetings?|ratings?|signals?|performance)\b.*\b(?:coe|apm)\s+(?:owner|owners|team)?\b/i;
  const thresholdAnalytics = /\b(?:average|avg|rating|qbos?|meetings?)\b.*\b(?:above|below|over|under|at least|at most|minimum|maximum|or higher|or lower|zero|no)\b|\b(?:above|below|over|under|at least|at most)\b.*\b(?:rating|qbos?|meetings?)\b/i;
  const portfolio = /\b(?:my|our)\s+(?:accounts?|portfolio|team)\b/i;
  const broadDashboard = /\b(?:dashboard|scorecard|leaderboard|rankings?)\b/i;
  const naturalRankTarget = /\b(?:accounts?|sdrs?|sales reps?|reps?|coe|apm|atls?|tls?)\s+(?:with|having)\s+(?:the\s+)?(?:most|fewest|least|highest|lowest|best|better|worst)\b.*\b(?:qbos?|meetings?|ratings?|show\s+rate|signals?)\b|\b(?:top|best|better|highest|lowest|worst)\s+performing\s+(?:account|sdr|sales rep|rep)\b.*\b(?:by|for)\s+(?:qbos?|meetings?|ratings?|show\s+rate|signals?)\b/i;
  // A rating type such as "Sunil's TL rating" is a single-person Rating
  // request, not a request to group by TL. Universal analysis owns ratings
  // only when the language names a collection/dimension or an explicit group.
  const groupedRatings = /\b(?:sdrs?|accounts|coe\s+owners?|apm\s+owners?|team leads|tls?|atls)\b.{0,30}\bratings?\b|\bratings?\b.{0,30}\b(?:sdrs?|accounts|coe\s+owners?|apm\s+owners?|team leads|tls?|atls)\b/i;
  const selfPerformance = /\bhow\s+am\s+i\s+doing\b|\bwhere\s+do\s+i\s+rank\b|\bwhere\s+(?:am\s+i|is\s+my\s+team|are\s+my\s+accounts?)\s+(?:struggling|weak|behind|doing\s+well)\b|\bmy\s+(?:performance|numbers?|scorecard|dashboard)\b|\bhow\s+are\s+my\s+(?:numbers?|accounts?|team)\b/i;
  const distributionQuestion = /\bwhere\s+(?:are|is|were|was|do|did)\b.*\b(?:qbos?|meetings?|no\s*shows?|shows?|ratings?|signals?)\b|\bwhere\b.*\bcoming\s+from\b/i;
  const unmappedCoeAudit = /\b(?:qbos?|meetings?|records?|accounts?)\b.*\b(?:unmapped\s+coe|missing\s+coe(?:\s+mapping)?|no\s+coe\s+(?:mapping|mapped)|without\s+(?:a\s+)?mapped\s+coe)\b|\b(?:unmapped\s+coe|missing\s+coe(?:\s+mapping)?|no\s+coe\s+(?:mapping|mapped)|without\s+(?:a\s+)?mapped\s+coe)\b.*\b(?:qbos?|meetings?|records?|accounts?)\b/i;

  return dimensions.test(lower) || ownerAnalytics.test(lower) || thresholdAnalytics.test(lower) || portfolio.test(lower) || broadDashboard.test(lower) || naturalRankTarget.test(lower) || groupedRatings.test(lower) || isGenericGroupedRatingLanguage(lower) || selfPerformance.test(lower) || distributionQuestion.test(lower) || unmappedCoeAudit.test(lower);
}

export function parseUniversalAnalysisSpec(text, snapshot, actorContext, existing = null) {
  const raw = String(text || "");
  const lower = normalize(raw);
  const metrics = parseMetrics(lower);
  const ownerFilters = parseOwnerFilters(raw, snapshot, existing?.ownerFilters);
  const parsedGroup = parseGroupBy(lower, actorContext);
  const ownerAccountRequest = hasAnyOwnerFilter(ownerFilters) && /\b(?:accounts?|portfolio|clients?)\b/i.test(lower);
  const groupBy = parsedGroup || (ownerAccountRequest ? "account" : existing?.groupBy || "");
  const explicitThreshold = parseThreshold(lower, metrics);
  const metricChangedAwayFromThreshold = Boolean(
    metrics.length &&
    existing?.threshold?.metric &&
    !metrics.includes(existing.threshold.metric)
  );
  const threshold = explicitThreshold || (metricChangedAwayFromThreshold ? null : existing?.threshold || null);
  const explicitMinimumSampleSize = parseMinimumSampleSize(lower);
  const metricChangedAwayFromRatings = Boolean(
    metrics.length &&
    existing?.metrics?.some(metric => metric === "avg_sdr_rating" || metric === "avg_tl_rating") &&
    !metrics.some(metric => metric === "avg_sdr_rating" || metric === "avg_tl_rating")
  );
  const minimumSampleSize = explicitMinimumSampleSize || (metricChangedAwayFromRatings ? 0 : existing?.minimumSampleSize || 0);
  const sort = parseSort(lower, metrics, existing);
  const asksCompleteGroupSet = /\b(?:all|every|each)\b|\bcomplete\s+list\b|\bfull\s+list\b|\bentire\s+list\b/i.test(lower) && Boolean(groupBy);
  const completeActorScope =
    (hasTeamReference(raw) && Boolean(actorContext?.teamSdrs?.length)) ||
    (hasAccountPortfolioReference(raw) && Boolean(actorContext?.ownedAccounts?.length));
  const explicitZeroUniverse = /\b(?:including?|include)\s+(?:all\s+)?(?:zero|no)(?:[-\s]*qbos?)?(?:\s+(?:sdrs?|accounts?|clients?))?\b/i.test(lower) || /\b(?:zero|no)[-\s]*qbos?\b/i.test(lower) || /\bwithout\s+(?:any\s+)?qbos?\b|\bno\s+meetings?\b/i.test(lower);
  const includeZero = explicitZeroUniverse || asksCompleteGroupSet || completeActorScope || Boolean(existing?.includeZero);
  const compare = /\b(?:improv(?:e|ed|ement|ing)|declin(?:e|ed|ing)|changed?|change|compare|comparison|versus|vs|trend|grew|growth|fell|dropped|increased|decreased)\b/i.test(lower) || Boolean(existing?.compare);

  const finalGroup = groupBy || inferDefaultGroup(lower, actorContext, ownerFilters);
  const finalMetrics = metrics.length
    ? metrics
    : existing?.metrics?.length
      ? [...existing.metrics]
      : defaultMetrics(lower, finalGroup, actorContext);

  return {
    metrics: finalMetrics,
    groupBy: finalGroup,
    ownerFilters,
    threshold,
    minimumSampleSize,
    sortMetric: sort.metric || finalMetrics[0] || "qbo_total",
    sortDirection: sort.direction,
    limit: sort.limit,
    limitExplicit: includeZero ? false : sort.limitExplicit,
    completeList: sort.completeList || includeZero,
    includeZero,
    compare,
    actorRelative: hasSelfReference(raw) || hasTeamReference(raw) || hasAccountPortfolioReference(raw)
  };
}

export function isGenericGroupedRatingLanguage(text) {
  const lower = normalize(text);
  if (!/\bratings?\b/.test(lower)) return false;
  // Explicit person possessives are person-rating requests, not global groups.
  if (/\b[a-z][a-z .'-]{1,60}['’]s\s+(?:sdr|tl|team\s+lead)?\s*ratings?\b/.test(String(text || ""))) return false;
  return /^(?:show\s+)?(?:sdr|tl|team\s+lead)\s+ratings?\b/.test(lower) ||
    /\b(?:rank|ranking|show|list)\s+(?:all\s+|every\s+|each\s+)?sdrs?\b.*\bratings?\b/.test(lower) ||
    /\bevery\s+sdr['’]?s\s+(?:sdr|tl|team\s+lead)?\s*ratings?\b/.test(lower) ||
    /\bwhich\s+sdr\b.*\b(?:highest|lowest|best|worst)\b.*\bratings?\b/.test(lower);
}

function parseMetrics(lower) {
  const result = [];
  const add = metric => { if (!result.includes(metric)) result.push(metric); };

  if (/\b(?:tl|team lead)\s+(?:average\s+)?ratings?\b|\b(?:average|avg)\s+(?:tl|team lead)\s+ratings?\b|\btl\s+rating\s+(?:average|avg)\b/.test(lower)) add("avg_tl_rating");
  if (/\bsdr\s+(?:average\s+)?ratings?\b|\b(?:average|avg)\s+sdr\s+ratings?\b|\bsdr\s+rating\s+(?:average|avg)\b/.test(lower)) add("avg_sdr_rating");
  if (/\bshow\s+rate\b/.test(lower)) add("show_rate");
  if (/\bno\s*shows?\b|\bnoshow\b/.test(lower)) add("no_show_count");
  if (/\bshows\b|\bshow\s+count\b|\bnumber\s+of\s+shows?\b|\b(?:ended|end|verdict|status)\s+(?:as\s+)?show\b/.test(lower) && !/\bshow\s+rate\b/.test(lower)) add("show_count");
  if (/\breschedul(?:e|ed|ing)\b/.test(lower)) add("rescheduled_count");
  if (/\bcancell?ed\b/.test(lower)) add("cancelled_count");
  if (/\baccepted\b/.test(lower) && !/not\s+accepted/.test(lower)) add("accepted_count");
  if (/\bhigh[- ]signal\b|\bhigh\s+(?:buying|commercial)\s+signals?\b/.test(lower)) add("high_signal_count");
  if (/\bmedium[- ]signal\b/.test(lower)) add("medium_signal_count");
  if (/\bqbo\s+pace\b|\bpace\s+of\s+qbos?\b/.test(lower)) add("qbo_pace");

  if (/\bmeeting\s+qbos?\b/.test(lower)) add("meeting_qbo");
  if (/\bndas?\b/.test(lower)) add("nda");
  if (/\brfqs?\b/.test(lower)) add("rfq");

  if (/\bmeetings?\s+booked\b|\bbooked\s+meetings?\b/.test(lower)) add("meetings_booked");
  else if (/\bmeetings?\b/.test(lower)) add("meetings_aligned");

  if (/\bqbos?\b|\bqualified\s+business\s+opportunit(?:y|ies)\b/.test(lower)) {
    add("qbo_total");
    if (!/\b(?:only|just)\s+(?:meeting|nda|rfq)/.test(lower)) {
      add("meeting_qbo");
      add("nda");
      add("rfq");
    }
  }

  if (/\bratings?\b/.test(lower) && !result.some(metric => metric.includes("rating"))) {
    add("avg_sdr_rating");
    add("avg_tl_rating");
  }

  return result;
}

function parseGroupBy(lower, actorContext) {
  // Rating labels name the metric/reviewer, not the grouping dimension.
  // A generic rating ranking/list is a per-SDR population even when the phrase
  // says `TL Rating`; only explicit `by TL/team lead` analytics group by TL.
  if (isGenericGroupedRatingLanguage(lower)) return "sdr";
  if (/\b(?:rank|ranking|show|list)\s+(?:all\s+|every\s+|each\s+)?sdrs?\b|\bevery\s+sdr['’]?s\b|\bwhich\s+sdr\b.*\b(?:highest|lowest|best|worst)\b/.test(lower)) return "sdr";

  // Generic group-by grammar. These phrases compile to one typed dimension
  // instead of creating phrase-specific report handlers.
  const groupCue = "(?:by|group(?:ed)?\\s+by|break\\s+down\\s+by|breakdown\\s+by)";
  if (new RegExp(`\\b${groupCue}\\s+(?:coe)(?:\\s+owner)?\\b`).test(lower)) return "coe_owner";
  if (new RegExp(`\\b${groupCue}\\s+(?:apms?)(?:\\s+owners?)?\\b`).test(lower)) return "apm_owner";
  if (new RegExp(`\\b${groupCue}\\s+(?:sdr|sales\\s+rep|rep)s?\\b`).test(lower)) return "sdr";
  if (new RegExp(`\\b${groupCue}\\s+(?:atl)s?\\b`).test(lower)) return "atl";
  if (new RegExp(`\\b${groupCue}\\s+(?:tl|team\\s+lead)s?\\b`).test(lower)) return "team_lead";
  if (new RegExp(`\\b${groupCue}\\s+accounts?\\b`).test(lower)) return "account";
  if (new RegExp(`\\b${groupCue}\\s+(?:verdict|outcome)s?\\b`).test(lower)) return "outcome";
  if (new RegExp(`\\b${groupCue}\\s+(?:booked\\s+date\\s+)?months?\\b`).test(lower)) return "month";
  if (new RegExp(`\\b${groupCue}\\s+actual\\s+date\\s+months?\\b`).test(lower)) return "month";

  // Distribution grammar: "Where are QBOs/No Shows coming from?" defaults to
  // Account because the user is asking which business area contributes the
  // result. Explicit SDR/owner/team words below still override this default.
  if (/\bwhere\s+(?:am\s+i|are\s+my\s+accounts?)\s+(?:struggling|weak|behind|doing\s+well)\b/.test(lower)) return "account";
  if (/\bwhere\s+is\s+my\s+team\s+(?:struggling|weak|behind|doing\s+well)\b/.test(lower)) return "sdr";
  if (/\bwhere\b.*\b(?:sdrs?|sales reps?|reps?)\b/.test(lower)) return "sdr";
  if (/\bwhere\b.*\b(?:coe\s+owners?|coe\s+team)\b/.test(lower)) return "coe_owner";
  if (/\bwhere\b.*\b(?:apm\s+owners?|apm\s+team)\b/.test(lower)) return "apm_owner";
  if (/\bwhere\s+(?:are|is|were|was|do|did)\b.*\b(?:qbos?|meetings?|no\s*shows?|shows?|ratings?|signals?)\b|\bwhere\b.*\bcoming\s+from\b/.test(lower)) return "account";

  // Natural superlative targets such as "account with most QBOs" are
  // analytical group requests even when they omit rank/top/by grammar.
  if (/\baccounts?\s+(?:with|having)\s+(?:the\s+)?(?:most|fewest|least|highest|lowest|best|better|worst)\b|\b(?:top|best|better|highest|lowest|worst)\s+performing\s+accounts?\b/.test(lower)) return "account";
  if (/\b(?:sdrs?|sales reps?|reps?)\s+(?:with|having)\s+(?:the\s+)?(?:most|fewest|least|highest|lowest|best|better|worst)\b/.test(lower)) return "sdr";

  // Prefer the grammatical target of rank/top/all/by before metric words.
  // Example: "Rank accounts by average SDR Rating" groups by Account; the
  // word SDR describes the metric and must not steal the grouping dimension.
  if (/\b(?:rank|ranked|ranking|top|bottom|highest|lowest|best|worst|all|each|every)\s+(?:the\s+)?accounts?\b|\b(?:by|per)\s+(?:each\s+)?accounts?\b|\bwhich\s+accounts?\b|\baccount[ -]?wise\b|\bmy\s+accounts?\b|\bportfolio\b/.test(lower)) return "account";
  if (/\b(?:rank|ranked|ranking|top|bottom|highest|lowest|best|worst|all|each|every)\s+(?:the\s+)?(?:sdrs?|sales reps?|reps?)\b|\b(?:by|per)\s+(?:each\s+)?(?:sdrs?|sales reps?|reps?)\b|\bwhich\s+(?:sdrs?|sales reps?|reps?)\b|\bsdr[ -]?wise\b/.test(lower)) return "sdr";
  if (/\b(?:rank|ranked|ranking|top|bottom|highest|lowest|best|worst|all|each|every)\s+(?:the\s+)?coe\s+(?:owners?|members?|team)\b|\b(?:by|per)\s+(?:each\s+)?coe\s+(?:owners?|members?|team)\b|\bcoe[ -]?owner[ -]?wise\b|\bwhich\s+coe\b|\bcoe\b.{0,25}\b(?:most|least|highest|lowest|best|worst)\b/.test(lower)) return "coe_owner";
  if (/\b(?:rank|ranked|ranking|top|bottom|highest|lowest|best|worst|all|each|every)\s+(?:the\s+)?apms?(?:\s+(?:owners?|members?|team))?\b|\b(?:by|per)\s+(?:each\s+)?apm\s+(?:owners?|members?|team)?\b|\bapm[ -]?owner[ -]?wise\b|\bwhich\s+apm\b|\bapm\b.{0,25}\b(?:most|least|highest|lowest|best|worst)\b/.test(lower)) return "apm_owner";
  if (/\b(?:by|per|each|every|all)\s+(?:the\s+)?(?:team leads?|tls?)\b|\b(?:by|per)\s+(?:each\s+)?team\s+lead\b|\btl[ -]?wise\b/.test(lower)) return "team_lead";
  if (/\b(?:by|per|each|every|all)\s+(?:the\s+)?atls?\b|\b(?:by|per)\s+(?:each\s+)?atl\b|\batl[ -]?wise\b/.test(lower)) return "atl";
  if (/\b(?:by|per|each|every|all)\s+(?:the\s+)?companies?\b|\bcompany[ -]?wise\b/.test(lower)) return "company";
  if (/\b(?:by|per|each|every|all)\s+(?:the\s+)?slots?\b|\bslot[ -]?wise\b|\bshow\s+rate\s+by\s+slot\b/.test(lower)) return "slot";
  if (/\b(?:by|per|each)\s+day\b|\bdaily\b/.test(lower)) return "day";
  if (/\b(?:by|per|each)\s+week\b|\bweekly\b|\bweek[- ]wise\b/.test(lower)) return "week";
  if (/\b(?:by|per|each)\s+month\b|\bmonthly\b|\bmonth[- ]wise\b/.test(lower)) return "month";

  if (/\b(?:show|list)\s+(?:me\s+)?(?:all\s+|every\s+|each\s+)?accounts?\b/.test(lower)) return "account";
  if (/\b(?:show|list)\s+(?:me\s+)?(?:all\s+|every\s+|each\s+)?sdrs?\b/.test(lower)) return "sdr";

  // Natural rating phrases without an explicit "by" still imply a group.
  if (!/\b(?:average|avg)\s+sdr\s+ratings?\b/.test(lower) && /\b(?:sdr\s+ratings|sdrs\s+ratings?|sales reps\s+ratings?|reps\s+ratings?)\b|\bratings?\s+(?:of|for|by)\s+(?:all\s+)?sdrs?\b/.test(lower)) return "sdr";
  if (/\baccounts?\s+ratings?\b|\bratings?\s+(?:of|for|by)\s+accounts?\b/.test(lower)) return "account";
  if (/\b(?:my|our)\s+team\b/.test(lower) && actorContext?.teamSdrs?.length) return "sdr";
  return "";
}

function parseOwnerFilters(text, snapshot, existing = {}) {
  const filters = {
    coe: [...(existing?.coe || [])],
    apm: [...(existing?.apm || [])],
    tl: [...(existing?.tl || [])],
    atl: [...(existing?.atl || [])]
  };

  if (/\b(?:unmapped\s+coe|no\s+coe\s+(?:mapping|mapped)|without\s+(?:a\s+)?mapped\s+coe|missing\s+coe(?:\s+mapping)?)\b/i.test(String(text || ""))) {
    filters.coe = ["Unmapped COE"];
    return filters;
  }

  const roleEntries = [["COE", "coe"], ["APM", "apm"], ["TL", "tl"], ["ATL", "atl"]];
  const roleMatches = roleEntries.map(([role, key]) => ({ role, key, names: findRoleNamesInText(text, snapshot, role) }));
  const possessivePortfolio = /\b[^?.,;]+['’]s\s+(?:accounts?|portfolio|clients?)\b/i.test(String(text || ""));
  const uniquePossessiveRole = possessivePortfolio
    ? roleMatches.filter(item => item.names.length > 0)
    : [];

  for (const { role, key, names } of roleMatches) {
    const roleQualified = new RegExp(`\\b${role}(?:\\s+owner)?\\s*(?:is|=|:)\\s*`, "i").test(String(text || ""));
    const unambiguousPossessive = uniquePossessiveRole.length === 1 && uniquePossessiveRole[0].role === role;
    if (!roleQualified && !unambiguousPossessive) continue;
    for (const name of names) {
      if (!filters[key].includes(name)) filters[key].push(name);
    }
  }

  // Natural portfolio language such as "all accounts owned by Karan B" is
  // an ownership constraint even without an explicit COE/APM token. Resolve
  // it across the only roles that authoritatively own account portfolios.
  if (!hasAnyOwnerFilter(filters)) {
    const portfolioOwner = resolvePortfolioOwnerReference(text, snapshot);
    if (portfolioOwner.status === "MATCHED") {
      const key = portfolioOwner.role === "APM" ? "apm" : "coe";
      filters[key] = [portfolioOwner.canonical];
    }
  }

  return filters;
}

function parseThreshold(lower, metrics) {
  // "including zero QBOs" expands the displayed account population; it is
  // not a request to hide every non-zero account.
  if (/\binclud(?:e|es|ing)\s+(?:(?:accounts?|clients?)\s+(?:with|having)\s+)?(?:zero|no)\s+qbos?\b/i.test(lower)) return null;

  const metric = chooseThresholdMetric(lower, metrics);
  if (!metric) return null;

  // A numeric token can belong to only one semantic role. Remove dates,
  // durations and clock values before threshold parsing so a request such as
  // "average TL Rating in the last 2 weeks" cannot become Rating = 2.
  const thresholdText = maskTemporalNumbers(lower);

  if (/\b(?:zero|no)\s+qbos?\b|\bwithout\s+(?:any\s+)?qbos?\b/.test(thresholdText)) {
    return { metric: "qbo_total", operator: "=", value: 0 };
  }

  // Bind the comparison operator to the metric's own value, not to another
  // constraint later in the sentence. This prevents:
  //   "TL Rating below 3 and at least 5 rated calls"
  // from accidentally applying >= 3 to TL Rating.
  const symbolic = thresholdText.match(/\b(?:average\s+|avg\s+)?(?:tl|team lead|sdr)?\s*ratings?\s*(<=|>=|<|>|=)\s*(\d+(?:\.\d+)?)/) ||
    thresholdText.match(/\b(?:qbos?|meetings?)\s*(<=|>=|<|>|=)\s*(\d+(?:\.\d+)?)/);
  if (symbolic) {
    return { metric, operator: symbolic[1], value: Number(symbolic[2]) };
  }

  const postfix = thresholdText.match(/\b(?:average\s+|avg\s+)?(?:tl|team lead|sdr)?\s*ratings?\s+(\d+(?:\.\d+)?)\s+or\s+(above|higher|more|greater|below|lower|less)\b/) ||
    thresholdText.match(/\b(?:qbos?|meetings?)\s+(\d+(?:\.\d+)?)\s+or\s+(above|higher|more|greater|below|lower|less)\b/);
  if (postfix) {
    const direction = /above|higher|more|greater/.test(postfix[2]) ? ">=" : "<=";
    return { metric, operator: direction, value: Number(postfix[1]) };
  }

  const phrase = thresholdText.match(/\b(?:average\s+|avg\s+)?(?:tl|team lead|sdr)?\s*ratings?\s+(?:(?:is|are|was|were)\s+)?(at least|minimum(?: of)?|not less than|greater than or equal to|more than or equal to|above|over|greater than|more than|higher than|at most|maximum(?: of)?|not more than|less than or equal to|lower than or equal to|below|under|less than|lower than|exactly|equal to)\s*(\d+(?:\.\d+)?)/) ||
    thresholdText.match(/\b(?:qbos?|meetings?)\s+(at least|minimum(?: of)?|not less than|greater than or equal to|more than or equal to|above|over|greater than|more than|higher than|at most|maximum(?: of)?|not more than|less than or equal to|lower than or equal to|below|under|less than|lower than|exactly|equal to)\s*(\d+(?:\.\d+)?)/) ||
    thresholdText.match(/\b(at least|minimum(?: of)?|not less than|greater than or equal to|more than or equal to|above|over|greater than|more than|higher than|at most|maximum(?: of)?|not more than|less than or equal to|lower than or equal to|below|under|less than|lower than|exactly|equal to)\s*(\d+(?:\.\d+)?)\b.{0,24}\b(?:tl|team lead|sdr)?\s*ratings?\b/);
  if (phrase) {
    return { metric, operator: operatorFromWords(phrase[1]), value: Number(phrase[2]) };
  }

  // Rating shorthand such as "average TL Rating 3" means equality only when
  // no comparison language is attached to that metric.
  const ratingNumber = thresholdText.match(/\b(?:rating|ratings|average|avg)\b[^0-9<>=]{0,25}([1-5](?:\.\d+)?)\b|\b([1-5](?:\.\d+)?)\b[^a-z0-9<>=]{0,8}(?:tl|sdr)?\s*ratings?\b/);
  const value = Number(ratingNumber?.[1] || ratingNumber?.[2]);
  return Number.isFinite(value) ? { metric, operator: "=", value } : null;
}

function maskTemporalNumbers(text) {
  return String(text || "")
    // Relative duration quantities.
    .replace(/\blast\s+\d{1,3}\s+(?:days?|weeks?|months?)\b/g, "last # duration")
    // Named calendar dates and ranges.
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*20\d{2})?/g, "calendar-date")
    // Numeric date forms.
    .replace(/\b(?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:\d{2}|20\d{2}))\b/g, "calendar-date")
    // Clock values.
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/g, "clock-time");
}

function operatorFromWords(words) {
  const value = String(words || "");
  if (/at least|minimum|not less than|greater than or equal to|more than or equal to/.test(value)) return ">=";
  if (/above|over|greater than|more than|higher than/.test(value)) return ">";
  if (/at most|maximum|not more than|less than or equal to|lower than or equal to/.test(value)) return "<=";
  if (/below|under|less than|lower than/.test(value)) return "<";
  return "=";
}

function chooseThresholdMetric(lower, metrics) {
  if (/\btl\b|\bteam lead\b/.test(lower) && metrics.includes("avg_tl_rating")) return "avg_tl_rating";
  if (/\bsdr\b/.test(lower) && metrics.includes("avg_sdr_rating")) return "avg_sdr_rating";
  if (/\bqbos?\b/.test(lower)) return "qbo_total";
  if (/\bmeetings?\b/.test(lower)) return metrics.includes("meetings_booked") ? "meetings_booked" : "meetings_aligned";
  if (metrics.length === 1) return metrics[0];
  return metrics.find(metric => metric.startsWith("avg_")) || "";
}

function parseMinimumSampleSize(lower) {
  const match = lower.match(/\b(?:at least|minimum|min(?:imum)?\s+of)\s+(\d+)\s+(?:rated\s+)?(?:calls?|ratings?|meetings?)\b/) ||
    lower.match(/\b(?:rated\s+calls?|rating\s+sample|sample\s+size)\s*(?:>=|=>)\s*(\d+)\b/) ||
    lower.match(/\bn\s*(?:>=|=)\s*(\d+)\b/);
  return Number(match?.[1] || 0) || 0;
}

function parseSort(lower, metrics, existing) {
  const explicitDirection = parseExplicitSortDirection(lower);

  const limitMatch = lower.match(/\b(?:top|bottom|highest|lowest|best|better|worst)\s+(\d{1,2})\b/);
  const asksComplete = /\b(?:all|every|each)\b|\bcomplete\s+list\b|\bfull\s+list\b|\bentire\s+list\b/.test(lower);
  const singularRanking = /\b(?:which|what)\s+(?:is\s+the\s+)?(?:best|better|top|highest)?\s*(?:performing\s+)?account\b|\b(?:best|better|top|highest)\s+performing\s+account\b|\baccount\s+with\s+(?:the\s+)?most\s+qbos?\b/.test(lower);
  // `all/every/complete` changes presentation coverage, not analytical scope.
  // Never translate it into an arbitrary Top 50 execution cap.
  const explicitNumericLimit = Boolean(limitMatch || singularRanking);
  const limitExplicit = explicitNumericLimit || (!asksComplete && Boolean(existing?.limitExplicit));
  const limit = limitMatch ? Number(limitMatch[1]) : singularRanking ? 1 : Number(existing?.limit || (asksComplete ? 50 : 10));
  let metric = metrics[0] || existing?.sortMetric || "qbo_total";
  if (/\btl\b/.test(lower) && metrics.includes("avg_tl_rating")) metric = "avg_tl_rating";
  else if (/\bsdr\b.*\brating\b/.test(lower) && metrics.includes("avg_sdr_rating")) metric = "avg_sdr_rating";
  else if (/\bshow\s+rate\b/.test(lower)) metric = "show_rate";
  else if (/\bmeetings?\b/.test(lower) && metrics.includes("meetings_aligned")) metric = "meetings_aligned";
  else if (/\bqbos?\b/.test(lower)) metric = "qbo_total";

  // Contextual transforms keep entity/time/group scope, but sort direction is
  // a property of the ranking metric. If the user changes that metric without
  // explicitly saying how to order it, reset to the new metric's default
  // (highest first) rather than inheriting an old ascending/descending choice.
  // Example:
  //   TL Rating, lowest -> highest
  //   "Now rank them by QBOs"
  // must become QBOs highest -> lowest.
  const metricChanged = Boolean(
    metrics.length &&
    existing?.sortMetric &&
    metric !== existing.sortMetric
  );

  const direction = explicitDirection || (metricChanged ? "desc" : existing?.sortDirection || "desc");

  return {
    metric,
    direction,
    limit: Math.min(Math.max(limit, 1), 50),
    limitExplicit,
    completeList: asksComplete || Boolean(existing?.completeList)
  };
}

function parseExplicitSortDirection(lower) {
  if (/\b(?:lowest|low)\s+to\s+(?:highest|high)|\bascending\b|\basc\b/.test(lower)) return "asc";
  if (/\b(?:highest|high)\s+to\s+(?:lowest|low)|\bdescending\b|\bdesc\b/.test(lower)) return "desc";
  if (/\b(?:bottom|lowest|fewest|worst|smallest|struggl(?:ing|ers?)|weak|behind)\b/.test(lower)) return "asc";
  if (/\b(?:top|highest|most|best|largest)\b/.test(lower)) return "desc";
  return "";
}

function defaultMetrics(lower, groupBy, actorContext) {
  if (/\b(?:dashboard|scorecard|performance|doing|struggling|weak|behind|overall|everything|all)\b/.test(lower)) {
    return ["qbo_total", "meetings_aligned", "avg_tl_rating", "show_rate", "high_signal_count"];
  }
  if (groupBy === "coe_owner" || groupBy === "apm_owner") {
    return ["qbo_total", "meeting_qbo", "nda", "rfq"];
  }
  if (hasAccountPortfolioReference(lower)) {
    return ["qbo_total", "meetings_aligned", "avg_tl_rating", "high_signal_count"];
  }
  if (hasTeamReference(lower) || actorContext?.sdrName) {
    return ["qbo_total", "avg_tl_rating", "meetings_aligned"];
  }
  return ["qbo_total"];
}

function inferDefaultGroup(lower, actorContext, ownerFilters = {}) {
  if (hasAccountPortfolioReference(lower)) return "account";
  if (hasTeamReference(lower)) return "sdr";
  if (hasAnyOwnerFilter(ownerFilters) && /\b(?:accounts?|portfolio|clients?)\b/.test(lower)) return "account";
  if (!/\b(?:average|avg)\s+sdr\s+ratings?\b/.test(lower) && /\b(?:sdr\s+ratings|sdrs\s+ratings?|sales reps\s+ratings?|reps\s+ratings?)\b/.test(lower)) return "sdr";
  if (/\baccounts?\s+ratings?\b/.test(lower)) return "account";
  if (/\b(?:coe owners?|coe team)\b/.test(lower)) return "coe_owner";
  if (/\b(?:apm owners?|apm team)\b/.test(lower)) return "apm_owner";
  return "";
}

function hasAnyOwnerFilter(filters = {}) {
  return ["coe", "apm", "tl", "atl"].some(key => Array.isArray(filters[key]) && filters[key].length > 0);
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9@&\s.>=<-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
