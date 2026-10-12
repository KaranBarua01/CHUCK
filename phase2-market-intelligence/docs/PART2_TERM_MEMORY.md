# Chuck Build 07C.1 — Persistent, Scoped Vocabulary Learning

**Status:** Offline source-note vocabulary memory, NOT machine-learning
model training, verified facts, source approval, live scraping, or
production deployment. This component is designed for future
permitted dynamic source discovery. The "new term" signal is a
heuristic candidate, not a definition.

## One-command learning from incoming research notes

From phase2-market-intelligence on the development branch:

    npm run research:dynamic -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging opportunities in automotive technology?" \
      --signals technology,risk \
      --cards-file examples/term-learning-demo-cards.v1.json \
      --memory-file chuck-term-memory.json

The two example notes are FICTIONAL and do not represent actual
publisher material. The normal dynamic output still includes
unexecuted search queries and unverified source cards. With
--memory-file AND --cards-file, the command additionally detects
candidate technical vocabulary in the local title/notes and saves
the term with its market/region, timestamps, example context,
publisher and original URL. The notes file must satisfy the
existing strict unverified source-card validation.

Memory is stored on disk in the explicit local
chuck-term-memory.json file (gitignored), not Cloudflare.
Cap: 150 entries total, 12 newly observed terms per run, and
four provenance references per term. Re-observations do not
duplicate a source link. Market and region scopes are separate.

## Approve vocabulary before query expansion

    npm run terms:review -- \
      --memory-file chuck-term-memory.json \
      --market "Automotive" --region "USA" \
      --term "software-defined vehicles" --action approve

Alternatively --action ignore blocks the term from query
expansion. Only observed terms can be reviewed. Approval means
"this term is worth researching", NOT "the linked claim is true",
"the publisher allows crawling", or "this is an investment signal".

Then rerun your research command, including
--memory-file chuck-term-memory.json but omitting --cards-file.
At most TWO reviewed terms add search-query suggestions
to the request; these are still NOT executed searches.
Cross-market terms do not leak into unrelated requests.

This is incremental vocabulary, not autonomous reasoning:
Chuck retains a terminology index with source provenance and
reuses human-approved search phrases. Future safe collection
may supply the same source-card schema; full claims, meanings,
source credibility and trend conclusions still require evidence
evaluation and human oversight.

No Cloudflare database, new remote resources, Worker deployment,
real publisher fetch, paid LLM, or expense is involved.
