// ======================================================
// CHUCK V3.1.2 / PHASE 1 - CALL SUMMARY SIGNAL EXTRACTION
// ======================================================
// This deterministic layer creates auditable signals.
// They are patterns/inferences, never confirmed QBOs.
// ======================================================

const SIGNAL_RULES = Object.freeze([
  {
    key: "currentRequirement",
    label: "Current requirement",
    weight: 4,
    patterns: [
      /\bcurrent(?:ly)?\s+(?:has|have|having|need|needs|requirement|requirements|looking|seeking)\b/i,
      /\bactive\s+(?:requirement|requirements|project|projects|rfq|rfqs)\b/i,
      /\blooking\s+for\b/i,
      /\bneeds?\s+(?:a|an|the|support|supplier|quote|pricing|machining|fabrication|coating|casting|molding)\b/i,
      /\brequirement\s+(?:now|currently|today|immediately)\b/i
    ]
  },
  {
    key: "futureRequirement",
    label: "Future requirement",
    weight: 2,
    patterns: [
      /\bfuture\s+(?:requirement|requirements|project|projects|opportunity|opportunities)\b/i,
      /\bupcoming\s+(?:requirement|requirements|project|projects|rfq|rfqs)\b/i,
      /\bcoming\s+(?:days|weeks|months|quarter)\b/i,
      /\blater\s+(?:this|in|on)\b/i,
      /\bfor\s+future\s+consideration\b/i
    ]
  },
  {
    key: "rfqMentioned",
    label: "RFQ mentioned",
    weight: 5,
    patterns: [
      /\brfq(?:s)?\b/i,
      /\brequest\s+for\s+quot(?:e|ation)\b/i,
      /\bquote(?:s|d|ing)?\b/i,
      /\bquotation\b/i
    ]
  },
  {
    key: "ndaMentioned",
    label: "NDA mentioned",
    weight: 5,
    patterns: [
      /\bnda\b/i,
      /\bnon[- ]disclosure\b/i,
      /\bconfidentiality\s+agreement\b/i
    ]
  },
  {
    key: "openToSuppliers",
    label: "Open to new suppliers",
    weight: 3,
    patterns: [
      /\b(?:always\s+)?open\s+to\s+(?:new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i,
      /\b(?:looking|willing|planning|ready)\s+to\s+onboard\s+(?:new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i,
      /\bnew\s+(?:supplier|vendor)\s+opportunit/i,
      /\badd(?:ing)?\s+(?:new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i
    ]
  },
  {
    key: "notOnboardingSuppliers",
    label: "Not onboarding suppliers",
    weight: -5,
    patterns: [
      /\bnot\s+(?:currently\s+)?onboard(?:ing)?\s+(?:new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i,
      /\bnot\s+(?:currently\s+)?open\s+to\s+(?:new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i,
      /\bno\s+(?:new\s+)?(?:supplier|vendor)\s+onboarding\b/i,
      /\bnot\s+(?:(?:actively|currently)\s+)?looking\s+for\s+(?:a\s+|any\s+|new\s+)?(?:supplier|suppliers|vendor|vendors)\b/i,
      /\bnot\s+(?:making|planning)\s+(?:any\s+)?changes?\s+to\s+(?:their|the|our)?\s*(?:supplier|vendor)\s+base\b/i,
      /\bnot\s+(?:changing|adding|replacing)\s+(?:their|the|our)?\s*(?:supplier|suppliers|vendor|vendors)\b/i,
      /\bno\s+plans?\s+to\s+(?:change|add|replace)\s+(?:supplier|suppliers|vendor|vendors)\b/i
    ]
  },
  {
    key: "pricingDiscussion",
    label: "Pricing discussion",
    weight: 3,
    patterns: [
      /\bpricing\b/i,
      /\bprice(?:s|d)?\b/i,
      /\bcost(?:ing|s)?\b/i,
      /\bcommercial\s+terms\b/i
    ]
  },
  {
    key: "supplierContext",
    label: "Current supplier situation",
    weight: 1,
    patterns: [
      /\bcurrent\s+supplier(?:s)?\b/i,
      /\bexisting\s+supplier(?:s)?\b/i,
      /\bincumbent\s+(?:supplier|vendor)s?\b/i
    ]
  },
  {
    key: "supplierIssue",
    label: "Current supplier issue",
    weight: 4,
    patterns: [
      /\bsupplier\s+(?:issue|issues|problem|problems|delay|delays|quality\s+issue|quality\s+issues)\b/i,
      /\balternative\s+supplier/i,
      /\breplace\s+(?:a\s+)?supplier/i,
      /\b(?:unhappy|dissatisfied)\s+with\s+(?:the\s+)?(?:current\s+)?supplier/i
    ]
  },
  {
    key: "capabilityInterest",
    label: "Capability interest",
    weight: 2,
    patterns: [
      /\binterested\s+in\s+(?:learning|understanding|knowing|hearing)\s+(?:more\s+)?about\s+(?:our|the)?\s*(?:capabilities|capability|services|manufacturing)/i,
      /\binterested\s+to\s+(?:learn|understand|know)\s+(?:more\s+)?about\s+(?:our|the)?\s*(?:capabilities|capability|services|manufacturing)/i,
      /\bopen\s+to\s+(?:an\s+)?introductory\s+(?:meeting|call|discussion)/i
    ]
  },
  {
    key: "technicalInterest",
    label: "Technical interest",
    weight: 2,
    patterns: [
      /\btechnical\s+(?:discussion|review|team|capabilities)\b/i,
      /\bengineering\s+(?:team|review|discussion)\b/i,
      /\btolerances?\b/i,
      /\bdrawing(?:s)?\b/i,
      /\bspecification(?:s)?\b/i
    ]
  },
  {
    key: "decisionMakerEngaged",
    label: "Decision-maker engaged",
    weight: 2,
    patterns: [
      /\bdecision[- ]maker\b/i,
      /\b(?:buyer|purchasing|procurement|sourcing|commodity|operations|engineering)\s+(?:manager|director|lead|head|agent)\b/i,
      /\binclude\s+(?:his|her|their)\s+(?:team|manager|director|colleague)\b/i
    ]
  },
  {
    key: "nextStepMeeting",
    label: "Meeting/next step agreed",
    weight: 2,
    patterns: [
      /\bagreed\s+to\s+(?:a|an|the)?\s*(?:meeting|call|discussion)\b/i,
      /\bmeeting\s+(?:was\s+)?scheduled\b/i,
      /\bintroductory\s+(?:meeting|call)\b/i,
      /\bfollow[- ]?up\b/i
    ]
  },
  {
    key: "informationRequested",
    label: "Information requested",
    weight: 1,
    patterns: [
      /\brequested\s+(?:the\s+)?(?:website|line\s*card|brochure|capabilities|information|email)\b/i,
      /\bsend\s+(?:an\s+)?(?:introductory\s+)?email\b/i,
      /\breceive\s+(?:our|the)\s+(?:information|line\s*card|brochure)\b/i
    ]
  },
  {
    key: "noCurrentRequirement",
    label: "No current requirement",
    weight: -4,
    patterns: [
      /\bno\s+(?:current|active|immediate)\s+(?:need|requirement|requirements|project|projects)\b/i,
      /\bdoes\s+not\s+currently\s+have\b/i,
      /\bnot\s+(?:currently\s+)?looking\b/i,
      /\bno\s+need\s+(?:right\s+now|at\s+this\s+time)\b/i,
      /\bno\s+active\s+projects?\b/i,
      /\bno\s+(?:current|active)\s+projects?\s+(?:requiring|needing)\s+(?:sourcing|supplier|vendor)\s+support\b/i
    ]
  },
  {
    key: "rejectionSignal",
    label: "Rejection/low interest",
    weight: -5,
    patterns: [
      /\bnot\s+interested\b/i,
      /\bdeclined\s+(?:our|the)\s+(?:service|services|meeting|offer)\b/i,
      /\bdo\s+not\s+use\s+outside\s+suppliers\b/i,
      /\bremove\s+(?:us|me)\s+from\b/i
    ]
  }
]);

export function extractCallSignals(record = {}) {
  const summary = String(record.callSummary || "").trim();
  const combined = [
    summary,
    record.material,
    record.commodity,
    record.specificPart,
    record.volume,
    record.urgency,
    record.jobTitle
  ].filter(Boolean).join("\n");

  const signals = [];
  let score = 0;

  for (const rule of SIGNAL_RULES) {
    const matched = rule.patterns.some(pattern => pattern.test(combined));
    if (!matched) continue;

    signals.push({
      key: rule.key,
      label: rule.label,
      weight: rule.weight
    });
    score += rule.weight;
  }

  if (record.material && !isNa(record.material)) {
    signals.push({ key: "materialSpecified", label: "Material specified", weight: 1 });
    score += 1;
  }

  if (record.commodity && !isNa(record.commodity)) {
    signals.push({ key: "commoditySpecified", label: "Commodity specified", weight: 1 });
    score += 1;
  }

  if (record.specificPart && !isNa(record.specificPart)) {
    signals.push({ key: "partSpecified", label: "Specific part specified", weight: 2 });
    score += 2;
  }

  if (record.volume && !isNa(record.volume)) {
    signals.push({ key: "volumeSpecified", label: "Volume specified", weight: 1 });
    score += 1;
  }

  // Resolve obvious semantic contradictions before assigning a level.
  // A sentence such as "no current requirement" must not simultaneously
  // contribute a positive Current-requirement score merely because another
  // structured field contains similar wording.
  const resolved = resolveSignalConflicts(signals, combined);
  score = resolved.reduce((sum, item) => sum + item.weight, 0);

  const keys = new Set(resolved.map(item => item.key));
  const strongPositive = [
    "currentRequirement",
    "rfqMentioned",
    "ndaMentioned",
    "openToSuppliers",
    "supplierIssue",
    "pricingDiscussion"
  ].some(key => keys.has(key));

  const hardNegative =
    keys.has("rejectionSignal") ||
    keys.has("noCurrentRequirement") ||
    keys.has("notOnboardingSuppliers");

  const engagedDespiteNoCurrentNeed =
    hardNegative &&
    !keys.has("rejectionSignal") &&
    ["capabilityInterest", "informationRequested", "nextStepMeeting", "technicalInterest"]
      .some(key => keys.has(key)) &&
    ["materialSpecified", "commoditySpecified", "partSpecified", "volumeSpecified", "supplierContext"]
      .some(key => keys.has(key));

  let level = "Low";
  if (!keys.has("rejectionSignal") && (score >= 3 || engagedDespiteNoCurrentNeed)) level = "Medium";
  if (!hardNegative && strongPositive && score >= 8) level = "High";

  return {
    score,
    level,
    signals: resolved,
    positiveSignals: resolved.filter(item => item.weight > 0),
    negativeSignals: resolved.filter(item => item.weight < 0),
    summaryAvailable: Boolean(summary)
  };
}

function resolveSignalConflicts(signals, combined = "") {
  const keys = new Set(signals.map(item => item.key));
  const text = String(combined || "");
  const explicitCurrentNeed = /\b(?:current|active|immediate)\s+(?:requirement|requirements|project|projects|need|needs)\b/i.test(text);

  return signals.filter(item => {
    if (item.key === "currentRequirement" && keys.has("noCurrentRequirement")) {
      return false;
    }

    if (
      item.key === "currentRequirement" &&
      keys.has("notOnboardingSuppliers") &&
      !explicitCurrentNeed
    ) {
      return false;
    }

    if (item.key === "openToSuppliers" && keys.has("notOnboardingSuppliers")) {
      return false;
    }

    return true;
  });
}

export function summarizeSignalCounts(records = []) {
  const counts = new Map();

  for (const record of records) {
    const seen = new Set();
    for (const signal of record.callSignals?.signals || []) {
      const label = String(signal?.label || "").trim();
      if (!label) continue;
      const key = String(signal?.key || label).trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function isNa(value) {
  return /^(?:na|n\/a|none|unknown|-)?$/i.test(String(value || "").trim());
}
