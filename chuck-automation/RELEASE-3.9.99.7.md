# Chuck 3.9.99.7 — Phase 1 Latency Collapse

Base: 3.9.99.6.

## Latency changes

- Normal Slack business requests now complete PLAN + ANALYZE + PRESENT inside the existing SLACK_EVENT_ROUTE queue consumer.
- Removes two extra queue waits from the normal business path.
- Removes staged plan/result Durable Object writes, reads, and cleanup from the normal business path.
- Conversation memory is loaded once for a normal full business turn instead of once per staged worker hop.
- Slack immutable dedupe claims run in parallel.
- The initial PROCESSING lifecycle transition stays request-local inside the queue and is persisted with the first reply/failure instead of blocking routing.
- Provenance and learning bookkeeping run with waitUntil after the Slack reply when queue execution context is available.

## Preserved

- Slack durable idempotency remains mandatory.
- Conversation state is still committed before the visible business answer so immediate follow-ups remain safe.
- Existing BUSINESS_PLAN / BUSINESS_ANALYZE / BUSINESS_PRESENT handlers remain for replay/backward compatibility.
- No D1 schema changes.
- No new Worker or Queue.
- Cleaner/Data Engine architecture is unchanged.
