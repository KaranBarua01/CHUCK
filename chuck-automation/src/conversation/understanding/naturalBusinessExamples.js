// ======================================================
// CHUCK 3.9.94ph1 - COMPACT NATURAL BUSINESS EXAMPLES
// ======================================================
// Semantic equivalence examples only. Never use these as business facts.
// All examples are read-only and map into existing canonical Chuck intents.
// ======================================================

export const NATURAL_BUSINESS_EXAMPLES = Object.freeze([
  Object.freeze({ utterance: 'Did Equimin get anything last month?', intent: 'qbo_summary', slots: 'account=Equimin; period=previous month', readOnly: true }),
  Object.freeze({ utterance: 'What did Phillips Precision land in August?', intent: 'qbo_summary', slots: 'account=Phillips Precision; period=August; metric=QBO', readOnly: true }),
  Object.freeze({ utterance: 'Were there cancellations this week?', intent: 'meeting_search', slots: 'raw_verdict=Cancelled; period=this week', readOnly: true }),
  Object.freeze({ utterance: "Show me the meetings where people didn't show this week", intent: 'meeting_search', slots: 'status=No Show; period=this week', readOnly: true }),
  Object.freeze({ utterance: 'Which meetings got moved to another day?', intent: 'meeting_search', slots: 'status=Rescheduled', readOnly: true }),
  Object.freeze({ utterance: 'Which accounts had the highest TL ratings in August?', intent: 'universal_analysis', slots: 'rating=TL; group=account; rank=desc; period=August', readOnly: true }),
  Object.freeze({ utterance: 'How were Ojas TL ratings last month?', intent: 'rating_insight', slots: 'person=Ojas; rating=TL; period=previous month', readOnly: true }),
  Object.freeze({ utterance: 'How did my accounts perform this month?', intent: 'universal_analysis', slots: 'actor_scope=my accounts; period=this month', readOnly: true }),
  Object.freeze({ utterance: 'What is going on with Equimin this month?', intent: 'account_insight', slots: 'account=Equimin; period=this month', readOnly: true }),
  Object.freeze({ utterance: 'How is Ojas doing this month?', intent: 'sdr_insight', slots: 'person=Ojas; period=this month', readOnly: true }),
  Object.freeze({ utterance: 'What slots are open tomorrow?', intent: 'slot_search', slots: 'period=tomorrow', readOnly: true }),
  Object.freeze({ utterance: 'Can Equimin and Orion meet after 10 AM ET tomorrow?', intent: 'slot_search', slots: 'accounts=Equimin,Orion; lower_time=10 AM ET; period=tomorrow', readOnly: true }),
  Object.freeze({ utterance: 'Any promising calls for Equimin this month?', intent: 'call_insight', slots: 'account=Equimin; period=this month; signals=promising', readOnly: true }),
  Object.freeze({ utterance: 'Which meetings mention pricing or drawings?', intent: 'meeting_signal_search', slots: 'signals=pricing,drawings', readOnly: true }),
  Object.freeze({ utterance: 'Who owns Lethbridge?', intent: 'organization_lookup', slots: 'account=Lethbridge', readOnly: true }),
  Object.freeze({ utterance: 'When was Equimin last RFQ?', intent: 'temporal_lookup', slots: 'account=Equimin; qbo_type=RFQ; temporal=last', readOnly: true }),
  Object.freeze({ utterance: 'Anything important yesterday?', intent: 'period_brief', slots: 'period=yesterday', readOnly: true }),
  Object.freeze({ utterance: 'Which COE owners had the most QBOs in August?', intent: 'universal_analysis', slots: 'group=COE; metric=QBO; rank=desc; period=August', readOnly: true }),
  Object.freeze({ utterance: 'Are there duplicate Response IDs?', intent: 'data_quality', slots: 'check=duplicate response ids', readOnly: true })
]);

export function naturalBusinessExamplePrompt() {
  return NATURAL_BUSINESS_EXAMPLES
    .map(example => `${example.utterance} => intent=${example.intent}; ${example.slots}`)
    .join('\n');
}
