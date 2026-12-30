# Architecture and API

[Home](../README.md) · [Configuration](configuration.md) · [Operations](operations.md)

The [provider factory](../src/services/provider.ts) selects a native SDK, gateway or OpenAI-compatible endpoint for model-backed operation. Schema mode uses provider-specific structured output. Text mode supplies JSON instructions. Both modes feed the same Zod validators. Local mode uses deterministic topic matching and publisher excerpts. The [storage interface](../src/dao/storage.ts) separates feed and worker operations from the [SQLite](../src/dao/sqlite.ts) and [Redis](../src/dao/redis.ts) implementations. Both paths use the same article identity, publication revisions and summary validation. See [provider settings](configuration.md#choose-an-ai-provider).

The system answers two different questions. **What should we read this week?** A scheduled refresh selects articles using titles and team interests. **What does each article report?** A separate queue reads the selected pages and writes short summaries. Readers can use the feed while summaries are still running.

![Configuration, feed collection, configurable ranking and storage, background summaries and the Bun web server](diagrams/architecture.svg)

[Editable architecture diagram](diagrams/architecture.drawio)

## Follow one story

The walkthrough describes model-backed processing. In local mode the worker checks the RSS description first and downloads the page only if it needs a better excerpt. Top 5 uses the same local scorer as feed selection.

1. **Collect.** The [refresh worker](../src/workers/newsFetcher.ts) reads the configured feeds in sequence. The [parser](../src/services/feedService.ts) skips undated and out-of-window entries. A feed that fails to parse contributes no items. The worker continues with the remaining feeds.
2. **Identify.** The [data layer](../src/dao/db.ts) derives a SHA-256 ID from the normalized publisher URL. It drops fragments and known marketing parameters while preserving article query parameters and the original link. A corrected headline retains its ID. A changed publication time, RSS description or validation version invalidates the saved summary.
3. **Select.** The [selection logic](../src/workers/selection.ts) orders candidates newest first. If collection produces no eligible stories, the worker leaves the stored feed untouched. The [AI service](../src/services/aiService.ts) sends numbered titles, topics and exclusions to the configured model. It maps the returned numbers back to known articles, attaches keywords and removes repeated IDs. The short numbers are valid only for that request.
4. **Publish.** The [news service](../src/services/newsService.ts) publishes the selected article IDs and refresh metadata together in the store. The home page sorts the stored articles by publication date. A new AI Top 5 request ranks this stored set and preserves the model's order. It cannot retrieve a story omitted by the refresh.
5. **Summarize.** The [queue](../src/workers/summaryMaker.ts) skips saved results. The [scraper](../src/services/scrapingService.ts) reads up to 12,000 characters in offline Chromium, falling back to the RSS description if the article cannot be read. The [formatter](../src/services/summaryFormat.ts) selects up to 40 numbered sentences totaling at most 4,200 characters. The model cites sentence numbers. The app resolves each citation locally and checks numerical claims, uncertainty and negation. Invalid optional fields are dropped. If the Issue fails validation, the app can retry with a configured alternate model, then select a complete, headline-related publisher sentence labeled **Source**. The checks cannot prove the meaning of a paraphrase.
6. **Display.** The [HTTP handler](../src/http.ts) renders the initial table. Bun transpiles the [TypeScript client](../src/resources/script.ts) once when the handler starts and serves it at `/script.js`. The client polls for pending summaries about every four seconds, updates cells by ID and builds the Excel file locally. Reload to pick up a changed article list.

For example, if two feeds publish the same URL with the same title, the worker keeps one record. When an analyst applies a limit of three and then requests AI Top 5, the ranking considers the entire stored feed. The export contains the returned ranked selection.

## Feed interface

The [article component](../src/resources/components/News.tsx) renders the publisher, date, linked headline and keyword tags. Both layouts use the same rows. The [Tailwind stylesheet](../src/resources/feed.css) stacks each row below 900 pixels. The browser builds Excel rows from the selected headlines, tags, summary text, dates and original links, including summaries hidden by the reader.

The [theme script](../src/resources/theme.js) runs before the stylesheet loads. It reads the saved preference or checks the system color scheme. The browser loads the stylesheet, scripts and Excel writer from the app itself. Changing the theme requires no API call.

## What survives a restart?

| State | Location | Lifetime |
| --- | --- | --- |
| Feed membership | SQLite feed record or Redis root hash | Ordered IDs, publication timestamp, configuration fingerprint and revision persist across restarts. |
| Articles and summaries | Separate records under `<root>:v2:` | Active records have no expiry. Removed records expire after 30 days. Returning articles can reuse matching summaries. |
| Summary progress | Bun queue and stored retry records | Restart rebuilds the queue. Failed rows retain reason, attempt count and next retry time for seven days. Success clears the retry record. |
| Ranking and AI Top 5 | Model ranking records | Results are reusable for 24 hours for the same model, prompt, topics, exclusions, requested size and ordered IDs and headlines. |
| Provider cooldown | Stored deadline and process memory | A new process restores the deadline at startup. Each environment has its own cooldown even if the account budget is shared. |
| Theme | Browser local storage | The `feed-theme` key stores light or dark across visits. If storage is unavailable, the toggle lasts until reload. |
| Visible rows and column visibility | Browser tab | Apply, Reset and Show/Hide operate on the loaded rows. The initial `?count=3` query limits the view. |

![Feed lifecycle and Redis retention](diagrams/persistence.svg)

[Editable persistence diagram](diagrams/persistence.drawio) · [Migration and rollback](operations.md#redis-migration-and-rollback)

The [entry point](../src/app.ts) starts listening before refresh. By default, a fresh feed skips initial RSS collection. The next refresh is due at the stored publication time plus the configured interval. A minute timer checks deadlines and calendar-window changes while the process is awake. Changed preferences, feeds, model or selection size invalidate the startup cache. An empty collection or failed ranking keeps the prior selection. With no stored feed, a ranking failure publishes recent candidates.

SQLite uses a transaction for each publication, guarded summary write and consistent member read. In Redis, a Lua script compares the expected revision before publishing. Reads fetch the feed field of the root hash and batch the articles and summaries in a revision-checked MGET. If publication intervenes, the reader retries once. Homepage and ranking reads share a five-second process cache invalidated on local writes. Readiness bypasses this cache. A late summary write cannot overwrite a newer publication. Keep one writer per environment because separate workers can still spend quota on duplicate work.

## HTTP interface

[OpenAPI JSON](http://localhost:3000/openapi.json) describes the API of a local instance. Each process accepts 30 Top 5 requests and five summary retry requests per minute across all readers. A limited request returns HTTP 429 with a `Retry-After` delay in seconds. Concurrent requests for the same ranking share one model call. The HTTP server limits bodies to 16 KiB.

| Request | Successful result | Failure or limit |
| --- | --- | --- |
| `GET /` | HTML with the current articles | A cached feed may be older than the active window. |
| `GET /health/ready` | Article count and refresh state | HTTP 503 for empty or unavailable storage. |
| `GET /metrics` | Aggregate JSON counters and queue totals | Process-local values reset on restart. |
| `GET /health` or `GET /health/live` | JSON with `status` and `timestamp` | Tests the HTTP listener only. |
| `POST /api/top` | Ordered JSON array of up to five IDs | HTTP 503 on an incomplete or failed ranking. The UI keeps its selection. |
| `GET /api/summaries` | Object keyed by article ID with `status`, optional `summary` and a failure `reason` when available | Snapshot of this process. The `X-Feed-Refreshing` header reports whether a refresh is running. |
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

Model-backed processing sends extracted text to the configured endpoint. Local processing keeps the text in the app. Review source URLs and data-sharing requirements before adding feeds. Treat model output as a reading aid. Verify versions, exploitation claims and mitigations at the original link. The app has no built-in authentication for these endpoints. Restrict access at the hosting layer if the feed is private or AI usage must be controlled.

The current implementation uses configured RSS feeds and an optional email digest. Dark-web monitoring, source credibility scores, trend dashboards and chat notifications remain outside the implemented workflow.
