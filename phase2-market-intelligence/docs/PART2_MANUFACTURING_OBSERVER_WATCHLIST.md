# CHUCK Build 10G — US Manufacturing & Industry Observer Watchlist

**Status: SOURCE DISCOVERY CATALOG ONLY, NOT OPEN DATA OR A LIVE CRAWLER.**
Added October 13, 2026 from the operator-supplied 100-site list. The
sites, descriptions and sector grouping come from that list. Domain
accessibility, feed existence, attribution and reuse rights have NOT
been individually verified for the 100 entries.

## Included sectors

| Operator-supplied sector | Candidates |
| --- | ---: |
| General manufacturing & capital projects | 20 |
| Casting, foundry and metallurgy | 20 |
| CNC machining and precision manufacturing | 20 |
| Fluid power, flow control and heavy machinery | 15 |
| US regional development and infrastructure | 15 |
| Supply chain, procurement and sourcing | 10 |
| **Total** | **100** |

There are 99 distinct hostnames: asminternational.org has two
separately submitted source locations. This is a US/North America
watchlist, not 100 confirmed US-hosted or US-only publishers.

`config/manufacturing-observers.v1.json` contains each submitted name,
locator, reason for inclusion, source category, known published-policy
flags and a deliberately disabled/review-only status.
`shared/manufacturingWatchlist.js` validates every record, reconciles
counts, rejects forged approvals and emits a bounded multi-sector
research preview. The CLI is
`scripts/preview-manufacturing-watchlist.mjs`.
Nothing is added to the trusted `sourceRegistry` or production workers.

## Known published-policy limitations (a small, documented sample)

- Industry Dive terms:
  https://www.industrydive.com/terms-of-use
  restrict automated page scraping, robots and reproducing content.
  Applies to Manufacturing Dive, Construction Dive and
  Supply Chain Dive brands. Keep as research links; do not
  schedule article scraping or bulk storage.
- Thomasnet terms:
  https://www.thomasnet.com/terms
  explicitly restrict data mining, scraping, robots and building
  third-party databases. Do not automatically ingest supplier
  records or articles.
- Fastmarkets:
  https://www.fastmarkets.com/platform/api/
  commodity and pricing APIs operate under data licensing,
  subscription credentials and scoped access. Its data is
  not suitable as a free open-data dependency.
- Engineering News-Record:
  https://www.enr.com/FAQ
  some rankings and articles require paid subscription.
  Free reading does not authorize bulk extraction.
- Federal Register:
  https://www.federalregister.gov/developers/documentation/api/v1
  has an openly documented public API with no API key. This is a
  STRONG CANDIDATE for a later separate rule/policy adapter,
  but its precise endpoint, terms, quotas and publication-status
  caveats must be verified. Important legal citations should
  refer to the official document on govinfo.gov.
- The other 93 websites are **not individually audited** for
  feed availability, access, robots, licensing, paywalls or
  commercial and AI-assisted reuse.

**A published RSS feed is not a blanket licence.**
CHUCK cannot assume permission to copy whole articles, redistribute
publisher analysis or mine site archives merely because headlines
are free or accessible through RSS. Do not bypass access controls.
If a site restricts automated use or requires negotiated access,
leave it disabled and use a different documented open source.

## Data-quality limitations

- Editorial articles, press releases and industry association
  newsletters reveal **leads**, not independently established
  production, demand, cost or investment statistics.
- Site-selection programs and trade associations may have
  promotional or sponsorship biases; announced facilities can
  later be delayed, downsized or canceled.
- Many websites repeat the same underlying corporate announcement;
  deduplicate by original company, site, project, announcement
  date and publication source. Ten articles repeating one PR
  statement are not ten independent sources.
- Casting and CNC publications describe machining applications,
  not measured automotive demand. Recalls reflect safety risk,
  not sales or market attractiveness.
- Some candidates have non-US readership or domains (.ca,
  North American coverage); the user-provided "US" label is not
  a verified geography filter.
- Some URLs may have changed owners, moved, require login,
  serve ads, block bots or be unavailable. Do not silently
  replace them with similarly named domains.
- Machine collection across 100 sites would increase requests,
  parsing maintenance, duplicate storage and the risk of
  exceeding the Cloudflare cost goal. Start with a small
  independently licensed pilot, cache only permitted metadata
  and verify sources separately.

## Published open data vs media watchlist

The catalog is distinct from
`config/open-data-sources.v1.json`, which tracks documented
no-signup structured APIs such as NHTSA, BLS and World Bank.
The media watchlist does NOT inherit any approvals, request
budgets, licensing or production readiness from that catalog.
Federal Register can be separately evaluated as a candidate for
the official policy lens; no automated Federal Register requests
have been authorized.

## Local Windows preview

From the existing CHUCK development branch and
`phase2-market-intelligence` directory:

```powershell
npm.cmd run research:industry-watchlist -- --market "Automotive" --region "USA" --question "Find evidence of US manufacturing expansion and supplier opportunities" --signals capacity,supply,technology,risk --max-sources 10
```

Expected output: 100 submitted entries, 99 unique hosts,
six sector categories, up to 10 multi-sector example leads,
known access flags, zero approved sources, zero network
requests, no Cloudflare writes and no AI calls.

Scope remains SOURCE-ONLY / OFFLINE. No automated publisher
queries, production D1 writes, deployment, API/AI charges or
publisher outreach. The approximate $5/month Cloudflare target
is not a guaranteed billing ceiling.

**Next safe action:** validate local watchlist preview and
select a small group of publishers for *published-terms*
verification, not an automatic 100-site scraper.

## Windows local acceptance (2026-10-13)

Operator replay confirmed **6/6 focused tests passed**, and the offline CLI reported **100 entries / 99 hostnames / six sectors**, with a limit of ten preview sources. Published terms for 93 entries remain unreviewed. The output was explicitly labelled `DISCOVERY_ONLY_NOT_OPEN_DATA`; no active collection, market thesis or permissions were established. This satisfies Build 10G local acceptance without moving any site into an executable source registry.
