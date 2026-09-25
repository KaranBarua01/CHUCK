// ======================================================
// CHUCK 3.3.0-alpha.2.5 - BUSINESS LANGUAGE CONTRACT
// ======================================================
// This file is the semantic contract between natural language and the
// deterministic business tools. The Conversation Engine may interpret what a
// user means, but these rules remain authoritative and are never delegated to
// an AI model.
// ======================================================

export const CONVERSATION_ENGINE_VERSION = "2.1";

export const BUSINESS_INTENTS = Object.freeze([
  "qbo_summary",
  "qbo_compare",
  "meeting_search",
  "meeting_signal_search",
  "slot_search",
  "account_insight",
  "sdr_insight",
  "universal_analysis",
  "temporal_lookup",
  "organization_lookup",
  "period_brief",
  "call_insight",
  "data_quality",
  "management_brief",
  "rating_insight",
  "explain_last",
  "drilldown_last",
  "unknown"
]);

export const BUSINESS_RULES = Object.freeze({
  qbo: {
    meaning: "Qualified Business Opportunity",
    types: ["Meeting", "NDA", "RFQ"],
    defaultDateBasis: "achievement",
    dateField: "Booked Date"
  },
  meetings: {
    defaultDateBasis: "execution",
    dateField: "Actual Date",
    explicitlyBookedDateBasis: "achievement"
  },
  ratings: {
    dateBasis: "achievement",
    dateField: "Booked Date",
    eligibility: "Approved=Yes Meeting QBOs only",
    blankValues: "ignored"
  },
  callSignals: {
    dateBasis: "execution",
    dateField: "Actual Date",
    evidenceField: "Call Summary",
    confirmedOutcome: false
  },
  universalAnalysis: {
    dimensions: ["SDR", "Account", "COE Owner", "APM Owner", "TL", "ATL", "Company", "Day", "Week", "Month"],
    qboDateBasis: "Booked Date",
    ratingDateBasis: "Booked Date / Approved=Yes Meeting QBOs",
    meetingDateBasis: "Actual Date",
    signalDateBasis: "Actual Date / Call Summary"
  },
  statuses: {
    historicalRescheduledField: "Event",
    finalOutcomeField: "Verdict"
  },
  week: {
    start: "Sunday",
    end: "Saturday"
  }
});

export const SIGNAL_KEY_LABELS = Object.freeze({
  currentRequirement: "Current requirement",
  futureRequirement: "Future requirement",
  rfqMentioned: "RFQ / quotation",
  ndaMentioned: "NDA",
  openToSuppliers: "Open to new suppliers",
  notOnboardingSuppliers: "Not onboarding/changing suppliers",
  pricingDiscussion: "Pricing discussion",
  supplierContext: "Current supplier situation",
  supplierIssue: "Current supplier issue",
  capabilityInterest: "Capability interest",
  technicalInterest: "Drawings / specifications / technical interest",
  decisionMakerEngaged: "Decision-maker engaged",
  nextStepMeeting: "Meeting / next step agreed",
  informationRequested: "Information requested",
  noCurrentRequirement: "No current requirement",
  rejectionSignal: "Rejection / low interest",
  materialSpecified: "Material specified",
  commoditySpecified: "Commodity specified",
  partSpecified: "Specific part specified",
  volumeSpecified: "Volume / quantity specified"
});

export function businessContractPrompt() {
  return [
    "QBO means Qualified Business Opportunity.",
    "QBO achievement/counts use Booked Date and combine Meeting + NDA + RFQ unless the user explicitly narrows the type.",
    "Meetings aligned/scheduled/happening use Actual Date; only explicit 'meetings booked' uses Booked Date.",
    "Promising calls and signal-based meetings use Actual Date and Call Summary evidence.",
    "Ratings use Booked Date, Approved=Yes Meeting QBOs only, ignore blank/non-numeric ratings, and report sample size.",
    "Historical Rescheduled is Event history. Final Show/No Show/Cancelled/Declined is Verdict/current outcome.",
    "Broad phrases such as 'what is going on with X' or 'how is X doing' mean overall account/SDR intelligence.",
    "Follow-ups transform the active plan rather than reconstructing an unrelated query.",
    "Corrections such as 'No, I meant September' modify only the corrected part of ACTIVE_PLAN.",
    "Pronouns/ordinals such as 'his', 'those accounts', and 'the second one' resolve only from deterministic conversation state/reference frames.",
    "WHEN questions use Booked Date for QBO/RFQ/NDA timing and Actual Date for meeting/outcome timing.",
    "WHO-owns questions use Mapping/Organization Graph, never AI guesswork.",
    "A request for records behind a number must drill into the immediately previous result's record IDs.",
    "When a business distinction is genuinely ambiguous, request clarification rather than guessing."
  ].join("\n");
}
