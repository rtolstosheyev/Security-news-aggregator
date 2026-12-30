# Architecture and API

[Home](../README.md) · [Configuration](configuration.md) · [Operations](operations.md)

The system answers two different questions. **What should we read this week?** A scheduled refresh selects articles using titles and team interests. **What does each article report?** A separate queue reads the selected pages and writes short summaries. Readers can use the feed while summaries are still running.

![Configuration, feed collection, Groq ranking, Redis storage, background summaries and the Bun web server](diagrams/architecture.svg)

[Editable architecture diagram](diagrams/architecture.drawio)

## Follow one story

1. **Collect.** The [refresh worker](../src/workers/newsFetcher.ts) reads the configured feeds in sequence. The [parser](../src/services/feedService.ts) skips undated and out-of-window entries. A feed that fails to parse contributes no items. The worker continues with the remaining feeds.
2. **Identify.** The [data layer](../src/dao/db.ts) hashes the URL, a hyphen and the title with SHA-256. A repeated URL and title produce the same article ID. A changed headline or a different URL produces another ID. For duplicates, the in-window cached record wins so its summary survives.
3. **Select.** The [selection logic](../src/workers/selection.ts) orders candidates newest first. If collection produces no eligible stories, the worker leaves Redis untouched. The [AI service](../src/services/aiService.ts) sends numbered titles, topics and exclusions to Groq. It maps the returned numbers back to known articles, attaches keywords and removes repeated IDs. The short numbers are valid only for that request.
4. **Publish.** The [news service](../src/services/newsService.ts) replaces the Redis hash with the ranked selection. The home page sorts the stored articles by publication date. A new AI Top 5 request ranks this stored set and preserves the model's order. It cannot retrieve a story omitted by the refresh.
5. **Summarize.** The [queue](../src/workers/summaryMaker.ts) skips stored summaries. For each missing summary, the [scraper](../src/services/scrapingService.ts) downloads HTML through the outbound client. Playwright reads the document offline and extracts up to 12,000 characters from the first matching content element or the body. Groq receives that text. Groq returns each claim with a short supporting excerpt. The [formatter](../src/services/summaryFormat.ts) checks that the passage appears in the extracted text, compares numerical claims with that passage and checks for lost uncertainty or negation. An unsupported issue fails the summary. Invalid optional fields and duplicate bullets are omitted. Only the formatted bullets and a validation flag are persisted for newly generated summaries. These checks cannot prove the meaning of a paraphrase.
6. **Display.** The [HTTP handler](../src/http.ts) renders the initial table. Bun transpiles the [TypeScript client](../src/resources/script.ts) once when the handler starts and serves it at `/script.js`. The client polls for pending summaries about every four seconds, updates cells by ID and builds the Excel file locally. Reload to pick up a changed article list.

For example, if two feeds publish the same URL with the same title, the worker keeps one record. When an analyst applies a limit of three and then requests AI Top 5, the ranking considers the entire stored feed. The export contains the returned ranked selection.

## Feed interface

The [article component](../src/resources/components/News.tsx) renders the publisher, date, linked headline and keyword tags. Both layouts use the same rows. The [Tailwind stylesheet](../src/resources/feed.css) stacks each row below 900 pixels. The browser builds Excel rows from the selected headlines, tags, summary text, dates and original links, including summaries hidden by the reader.

The [theme script](../src/resources/theme.js) runs before the stylesheet loads. It reads the saved preference or checks the system color scheme. The browser loads the stylesheet, scripts and Excel writer from the app itself. Changing the theme requires no API call.

## What survives a restart?

| State | Location | Lifetime |
| --- | --- | --- |
| Published articles | Upstash Redis hash | Each article ID maps to JSON with title, URL, publication timestamp, keywords and optional summary. Refresh replaces the selection. |
| Summary progress | Bun process | Each ID is queued, generating, ready or failed. Restart reconstructs the queue from Redis and retries missing work. |
| AI Top 5 | Bun process | Cached by the ordered list of stored IDs. A different list or a restart causes a new ranking. |
| Theme | Browser local storage | The `feed-theme` key stores light or dark across visits. If storage is unavailable, the toggle lasts until reload. |
| Visible rows and column visibility | Browser tab | Apply, Reset and Show/Hide operate on the loaded rows. The initial `?count=3` query limits the view. |

The [entry point](../src/app.ts) connects the HTTP handler and background workers to the same repository. The HTTP listener starts before the first refresh. With `USE_CACHED_FEED=1`, a populated cache skips the initial collection. Scheduled refreshes still run. An empty page checks readiness while the refresh runs. Later refreshes wait for queued writes and skip overlapping timer ticks. A failed ranking or empty model result leaves the previous feed intact. Without cached data, the app uses recent candidates instead. If there are no candidates, it leaves storage unchanged.

Article IDs must be 64 lowercase hexadecimal characters, matching the generated SHA-256 keys and retry API. Invalid cached records are skipped and logged as `cache.invalid_record`. If none remain readable, readiness fails. A Redis script writes a temporary hash and atomically renames it over the live key. A failed staging write leaves the current feed intact. A process-local queue cannot coordinate separate instances. Use one writer per key unless you add distributed coordination.

## HTTP interface

[OpenAPI JSON](http://localhost:3000/openapi.json) describes the API of a local instance. Each process accepts 30 Top 5 requests and five summary retry requests per minute across all readers. A limited request returns HTTP 429 with a `Retry-After` delay in seconds. Concurrent requests for the same ranking share one model call. The HTTP server limits bodies to 16 KiB.

| Request | Successful result | Failure or limit |
| --- | --- | --- |
| `GET /` | HTML with the current articles | A cached feed may be older than the active window. |
| `GET /health/ready` | Article count and refresh state | HTTP 503 for empty or unavailable storage. |
| `GET /metrics` | Aggregate JSON counters and queue totals | Process-local values reset on restart. |
| `GET /health` or `GET /health/live` | JSON with `status` and `timestamp` | Tests the HTTP listener only. |
| `POST /api/top` | Ordered JSON array of up to five IDs | HTTP 503 on an incomplete or failed ranking. The UI keeps its selection. |
| `GET /api/summaries` | Object keyed by article ID with `status` and optional `summary` | Snapshot of this process. The `X-Feed-Refreshing` header reports whether a refresh is running. |
| `POST /api/summaries` | Updated snapshot after queuing failed IDs | HTTP 400 unless the array contains 1–100 lowercase 64-character hexadecimal IDs and 409 during a refresh. Unknown or already active IDs are ignored. |

Inspect the current state from a local instance.

```sh
curl -fsS http://localhost:3000/health
curl -fsS http://localhost:3000/api/summaries
```

To retry a failed summary, substitute the ID from the snapshot. An accepted retry may still be queued.

```sh
curl -fsS http://localhost:3000/api/summaries \
  -H 'Content-Type: application/json' \
  --data '["REPLACE_WITH_FAILED_ARTICLE_ID"]'
```

## Trust boundaries

The [outbound client](../src/services/publicWeb.ts) accepts HTTP and HTTPS on default ports. It resolves public IPv4 addresses, pins the connection to a checked address and checks each redirect. The limits are four redirects, 15 seconds and 5 MiB per download. Chromium reads the fetched HTML offline with page scripts disabled. Publishers that require JavaScript, an IPv6-only connection or interactive verification may lack summaries.

The handler serves an allowlist of static assets. Its content security policy restricts scripts to the same origin and blocks framing. POST requests marked `Sec-Fetch-Site: cross-site` receive HTTP 403. Clients can omit that header, so these checks cannot identify callers.

The service sends extracted text to a third-party model. Review source URLs and data-sharing requirements before adding feeds. Treat model output as a reading aid. Verify versions, exploitation claims and mitigations at the original link. The app has no built-in authentication for these endpoints. Restrict access at the hosting layer if the feed is private or AI usage must be controlled.

The current implementation uses configured RSS feeds and an optional email digest. Dark-web monitoring, source credibility scores, trend dashboards and chat notifications remain outside the implemented workflow.
