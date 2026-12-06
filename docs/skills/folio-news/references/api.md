# Folio API contract

All requests target the configured HTTPS root origin and append only query authentication `hash=FOLIO_ACCESS_HASH`. Never display, persist or log that authenticated URL. Returned navigation URLs are credential-free: validate origin and exact endpoint before adding authentication. Redirects are forbidden. Do not use arbitrary endpoints, publisher fetches, crawl, or `/api/collect`.

## Discovery

`GET /api/feed-catalog?q=canada&q=economy&limit=25`

- Omit `q` for enumeration; otherwise 1–12 literal strings, each 1–80 characters. Matching is case/accent-insensitive substring **OR** over catalog metadata, not full article text. It is not regex, semantic search, or an AND query.
- Optional repeated `publisher` values are exact names; `limit` is 1–100, default 25. Follow returned `nextUrl`/cursor without altering its query. An unknown `publisher` value returns HTTP 400 naming the bad value and suggesting close valid publisher names from the catalog.
- Response: `schemaVersion:1`, `catalogVersion` (64 lowercase hex), `matchMode:"OR"`, `keywords`, `publishers:[{name,feedCount}]`, `inventoryCount`, `totalMatched`, `items`, `nextCursor`, `nextUrl`, `limits`.
- Each item: `feedId:"feed_" + 64 hex`, `publisher`, `section`, `url`, `ordering`, `format`, `isMain`, `description`, `descriptionSource:"catalog-label"`, `compatibility:"unverified"`, `matchedKeywords`, `matchedFields`, and possibly additional metadata. Labels are inventory metadata; descriptions derive from those labels, **not** publication-authored descriptions. No semantic alias expansion is performed. A broad inventory is not a guarantee a feed works.

Feed IDs derive from publisher, section and normalized URL, not array position.
Corrected labels/URLs change IDs; other metadata changes can change the catalog
version. Rediscover after 409, never reuse a cached plan blindly. In particular,
the five Reuters `All Reuters stories — … edition` references use the all-stories
query `when:24h site:reuters.com` with AU/CA/IN/SG/GB locale parameters. They are
not country-topic filters and do not guarantee local reporting. Do not mistake
the Canada edition for Canada-only economic coverage. `edition` and
`homepageScore` are informational/weight metadata, not relevance or access guarantees.

`POST /api/feed-fetch`

```json
{"catalogVersion":"<64 hex from discovery>","selections":[{"feedId":"feed_<64 hex>","candidateLimit":10}]}
```

Strict body: 1–8 unique IDs, each candidate limit 1–20; sum at most 100. Use the matching catalog version. The body is limited to 16,384 bytes with a three-second read deadline; arbitrary URLs/headers or extra fields are rejected. Response: `schemaVersion:1`, `catalogVersion`, `generatedAt`, `feedCount`, `failedFeedCount`, `candidateCount`, `uniqueCandidateCount`, `partial`, `feeds`.

Each feed has `feedId,publisher,section,url,requestedLimit,status`, optional `documentFormat`, `entryCount,eligibleCount,truncated,candidates,warnings` (string array), optional `httpStatus`. Status is `ok|empty|fetch_failed|parse_failed|deadline_exceeded|unsupported`. Candidates have `url,title,summary?`, `publishedAt` (ISO or null), `feedRank`. They are not full extracted articles. Do not turn absent dates into today's date.

`feedRank` is the original 1-based source position, not a relevance score. For
sitemap indexes it spans the combined child entry positions, including filtered
entries; duplicate article URLs retain their first occurrence. Child URLs resolve
against the final index URL after server-validated redirects, are deduplicated,
and must share that index's origin. The client still rejects redirects from Folio
itself; publisher redirects are handled only by the server's bounded transport.

`candidateLimit` is a ceiling on eligible candidate output, not a guarantee of
relevance or that many articles. Feeds are finite snapshots, not historical search.
Existing freshness filters reject dated non-editorial items older than **72 hours**;
editorial feeds allow **168 hours**. Dates over 24 hours ahead are rejected;
undated items can qualify. There is no `since`/archive/backfill override. A request
for "this week" can therefore yield only partial-week coverage; disclose the
actual dates and gaps rather than claiming a comprehensive weekly search.
On unsupported/empty results inspect warnings, choose another returned catalog
ID within the round budget or report a gap. Never invent IDs/URLs, override
compatibility, change format/domain allowlists, or bypass filtering.

Server work is bounded: 25-second network deadline (not a cold-start/CPU/end-to-end promise), concurrency 2 and one request per origin, 8 seconds per feed fetch including shallow same-origin sitemap traversal, 2 MB per document, 16 MB and 80 transport requests overall, at most 3 child sitemaps per index and 10 distinct Google resolution attempts overall. Each later Google resolution attempt has up to 8 seconds within the same 25-second request deadline, not an additional request-wide allowance. Parsers reject malformed/unsupported documents and HTML error pages; RSS/Atom/RDF, news/plain sitemaps, JSON Feed and Reuters JSON use shared filtering. HTTP 200 may contain failed feeds/partial results. HTTP 400 invalid input; 401 authentication; 409 stale catalog (rediscover and reselect, no blind replay); 413 oversized/slow body; 429 busy (`Retry-After: 5`, wait explicitly). Topic discovery does not create persisted reports or jobs.

## Daily candidates

`POST /api/links` and `GET /api/links` both start a fresh collection and save a new report; neither reads an old report. The CLI uses POST. Daily collection uses only ten Main feeds, not the whole catalog. Reports are versioned JSON with `websites[].sections[].articles[]` containing `url` and optional `summary`; counters include `feedCount,failedFeedCount` and `savedFile`. HTTP 502 means all feeds failed. Do not replay legacy Markdown reports. Summaries are feed metadata, not proof of full article reading.

`live`, `slowing` or official-listing claims in supplied research are not live
Folio availability checks. Some stored references are explicitly slowing or
unconfirmed; catalog membership never overrides freshness/domain/media filters.

## Selected-article saving

`POST /api/save-batch` body:

```json
{"urls":[{"url":"https://publisher.example/story","website":"Publisher","section":"Economy","title":"Feed Headline","summary":"Feed Snippet","publishedAt":"2026-12-05T21:28:00Z"}],"format":"markdown"}
```

Optional per-item `title` (at most 500 characters), `summary` (at most 5000) and `publishedAt` (ISO 8601 date or date-time) carry feed headline data; bounds violations return HTTP 400. At most 100 articles. HTTP 202 returns `callId,statusEndpoint,...`. Follow only `/api/save-batch/status?callId=...` on the same origin, authenticating it yourself. `GET` status returns `in progress|completed|partial|error` plus counters and `results` with save status, `savedFile`, `partial`, and possible errors. Each result may also carry `errorCode` (a fixed failure classification), `upstreamStatus` (the publisher HTTP status), and `evidence`. A result with `evidence:"headline_only"` and no `savedFile` means retrieval failed: the returned `title`/`summary`/`publishedAt` are feed metadata, not article text, and are never counted as saved. Poll no faster than five seconds. The client does not retry POST or poll automatically. Lost response without ID means uncertain submission, not permission to submit again. Free Render sleep/restarts can lose files/jobs; no automatic replay or durable storage is promised.

## Saved-file reading

`GET /api/agent/latest` returns `folder,snapshotId,collections` (call IDs), `articleCount,articles,nextManifestUrl`, plus counters/readiness/warnings. Articles include `filename,characters,bytes,sha256,partial,readUrl`. Follow every manifest page, pinned by `folder` and `snapshot` query parameters. Unique filenames must equal `articleCount`. Verify a new job's call ID and saved files against its terminal status before trusting latest.

`GET /api/agent/read?folder=...&snapshot=...&file=...` returns `folder,snapshotId,filename,offset,nextOffset,text,chunkCharacters,totalCharacters,totalBytes,sha256,partial,endOfArticle,nextUrl`. Follow sequentially until `endOfArticle:true` and `nextUrl:null`; concatenate text **without trimming or normalization**. Count Unicode code points (Python `len`), UTF-8 bytes and SHA-256 against the manifest. On 409 discard the incomplete session; do not mix snapshots. `nextManifestUrl` must target exactly `/api/agent/latest`, article navigation exactly `/api/agent/read`. Reject cross-origin URLs, credentials, fragments, hash parameters, unexpected paths/queries, changed pins, loops and unsafe filenames.

Article text includes optional metadata lines when available: `**Updated:** <date>` (article:modified_time) and `**Retrieved:** <ISO timestamp>` (when the article was saved). These are informational; snapshot dates are not publication dates.

Reading all saved files with valid checksums is distinct from successful complete publisher extraction. Preserve partial flags and collection failures in the final answer.

## Retrieval is a server concern

The API/client workflow is unchanged by retrieval-method fixes. Send original
publisher candidate URLs; do not select methods with wrapper URLs, extra request
fields or client-side publisher/proxy calls. Folio can return article text sourced
from Jina Markdown or archives. `sourceUrl`, where exposed in article JSON, records
the actual final retrieval URL, not necessarily the original publisher URL.
Keep publisher citations distinct from that provenance. Neither a method's local
test success nor `partial=false` establishes universal or deployed availability.

Request-level Folio 401 is an authentication failure; an upstream 401/403/429 or
unsupported-site message inside a per-article result does not establish invalid
Folio credentials. Preserve those failures and follow the
[saved-text quality checks](workflows.md#saved-text-quality-and-retrieval-failures)
without changing credentials or blindly replaying save jobs.
