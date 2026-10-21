# CHUCK Step 2 — Deterministic client-intelligence extractor

**Implementation scope:** CI-201 to CI-207. This is the **source-managed
intelligence-engine module** intended to run within the **existing**
\`chuck-client-intelligence\` Cloudflare Worker. It is not a newly provisioned
Worker and does not include a Wrangler configuration or HTTP route. The
deployed Worker source has not yet been independently reconciled with this
repository; that integration is Step 3.

## Exactly what this code does

- Fail-closed input checks for client scope, first-slot meeting header,
  official Circleback root sender, approved channel, unique message identities,
  source versions, hashes and size limits.
- Stateless, deterministic extraction: literal entity/product aliases;
  line/bullet/heading/action parsing; source-reported quantities, materials,
  constraints, no-shows, negative fit, procurement prerequisites and actions.
- Multi-observation source lines and separate buyer/product business cases.
- Versioned source units; full UTF-16 evidence offsets, line/section positions
  and provenance; always accounts for every source line.
- Unknown and ambiguous narrative remains an indexed \`unclassified\` item,
  not an invented business fact or discarded evidence.
- Statements that are tentative remain tentative. A hypothetical blanket
  purchase is **not** a placed PO. A manufacturer not making a component
  in-house is not automatically a commercially negative supplier fit.
- Reuses Step 1's \`CHUCK_INTELLIGENCE/v1\` contract and its strict semantic
  validator. Zero model, embedding, database or network calls.

The extracted output is **source-reported**, not verified independently.
The processing status "validated" means contract validation, not that every
commercial statement was interpreted correctly.

## Usage

Node.js 22, or Worker runtime able to import ESM + JSON modules:

\`\`\`js
import {processMeeting} from './src/intelligence/index.mjs';

const intelligence = processMeeting({
  clientId: 'bremer',
  meeting: {id: 'cb_meeting_id', title: 'Bremer <> Fives - Introduction'},
  source: {
    system:'circleback_slack_summary',
    workspaceId:'T0AGTJJ2562',
    channelId:'C0BMTE5G97D',
    rootTs:'1792512642.852499',
    sourceHash:'a'.repeat(64), // In production: actual canonical source hash
    sourceVersion:1,
    fingerprintVersion:'cb-source-v2-stable-block-ids',
    units:[
      {unitId:'1792512642.852499',version:1,contentHash:'b'.repeat(64),
       text:'<https://circleback.ai/meetings/test|Bremer <> Fives - Introduction>',
       userId:'U0B4Q20EP71'},
      {unitId:'1792512642.950459',version:1,contentHash:'c'.repeat(64),
       threadTs:'1792512642.852499',
       text:'*Overview*\n• Fives requires cylindrical grinding',
       userId:'UOTHER'}
    ]
  }
}, {processedAt:'2026-10-21T10:00:00Z'});
\`\`\`

\`sourceHash\` and \`contentHash\` are metadata from the **trusted Data Engine**
and are NOT rehashed from the normalized meeting in this step. Step 3 is
responsible for verifying the R2 evidence and canonical v2 fingerprints,
authenticating callers, and assembling latest-version source units. Never
accept user-supplied hashes or an allowlist as proof of authorization.

Only Bremer is approved by the **default trusted registry**. Approved clients
must be passed by the **trusted caller** through \`options.approvedClients\`.
Do not copy a client-provided allowlist from the message input. This option is
for future approved rollouts and permissioned test fixtures, not automatic
enrollment of every client. The input must match the first company before
\`<>\`, not merely mention it in the meeting title.

### Extending vocabulary without migrations

\`options.registry\` accepts a reviewed, versioned list of literal product,
material and process synonyms. The registry disallows executable regex rules.
Add a new component to \`products\` with a unique key, name and aliases. A new
type of attribute can be represented by the Step 1 contract without SQL
migrations.

**Limitations:** No AI means no reliable inference of ambiguous causal or
commercial meaning. Rules target explicit language and mark unsupported
statements for review. The extractor is deliberately conservative and does not
infer buyer intent from meeting scheduling or unconfirmed manufacturing fit.
The vocabulary is extendable; it is not a complete manufacturing ontology.

## Run tests

From repository root:

\`\`\`sh
cd chuck-client-intelligence
npm test
npm run check
\`\`\`

Test fixtures are synthetic paraphrases of Bremer–Dynamis, Bremer–Fives,
Acro–Specto and Corey–AVNA. They are NOT raw restricted meeting content.
Non-Bremer scenarios are run only with explicit test configuration.

## Step 3 remains separate

1. Audit the deployed \`chuck-client-intelligence\` Worker source and configure
   a restricted service binding from the existing Data Engine.
2. Assemble authorized parent + replies using existing private R2/D1 pointers,
   rejecting stale, missing or cross-client evidence.
3. Invoke this engine over an internal route with a trusted client allowlist.
4. Save validated intelligence outputs inside the existing R2 bucket at
   \`intelligence/v1/bremer/{meetingId}/intelligence.json\` and versioned runs.
5. Add retry/idempotency guards; only then consider controlled activation.

No new tables, R2 bucket, model service, auto-backfill or deployment are part
of this Step 2 change. Existing production feature flags remain untouched.
