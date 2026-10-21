# CI-401 — Connected Intelligence: Identity Foundation

Status: source-only, no production route activation. Existing `CHUCK_INTELLIGENCE/v1` unchanged.

## Contract
`shared/connected-contract/v1/identity.schema.json` describes `CHUCK_CONNECTED_IDENTITIES/v1`.
The dependency-free semantic validator checks unique IDs, provenance, source hashes,
review references and coverage.

## Scope
`resolveMeetingIdentities(validatedMeetingDocuments,{registry,clientId})` accepts
**validated detailed-intelligence JSON documents** from the authorized Data Engine.
It is a pure async Worker-safe function: no Slack, R2, D1, LLM or outbound HTTP calls.

Only trusted, explicitly reviewed canonical aliases may link entities across
meetings. Unreviewed entries get SOURCE-SCOPED provisional IDs, even if names match.
Same-name provisional records become review candidates, never automatic merges.

The default registry explicitly knows Bremer/Brimer, already versioned product,
material and process aliases. It does **not** assume the unrelated Fives legal
entity is identical merely because two meeting titles contain "Fives".

Identity IDs are SHA-256 derived from the client scope and identity key, not
sensitive authentication tokens. On client or source revocation, downstream
data owners must invalidate associated identity snapshots. This step performs
no persistence or public access.

The registry itself is an input from a **trusted service**, not a meeting
payload. Reviewed aliases are a deliberate administrator decision; never accept
user-controlled aliases as proof of shared entity identity.

## Tests
`cd chuck-client-intelligence && npm run check` includes CI-401 identity tests.
These cover ambiguity, identity stability, approved alias convergence, person
isolation, source references, tampered output, invalid source and no network use.

## Future dependencies
CI-402 will consume this identity contract and implement graph edges. CI-403
will add authorization-aware R2 storage, lineage and revisions. This PR does
not enable either engine, create D1 tables, or deploy Workers. Existing global
intelligence flags stay OFF.

## Important caveats
No-AI literal normalization cannot correctly resolve every organization or
identify legal corporate entities from text alone. Review remains necessary.
The extractor is currently selective, and source-reported observations retain
the completeness limitations of Layer 2.
