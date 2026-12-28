# Architecture and API

[Home](../README.md) · [Configuration](configuration.md) · [Operations](operations.md)

The system answers two different questions. **What should we read this week?** A scheduled refresh selects articles using titles and team interests. **What does each article report?** A separate queue reads the selected pages and writes short summaries. Readers can use the feed while summaries are still running.

![Configuration, feed collection, Groq ranking, Redis storage, background summaries and the Bun web server](diagrams/architecture.svg)

[Editable architecture diagram](diagrams/architecture.drawio)

## Follow one story

1. **Collect.** The [refresh worker](../src/workers/newsFetcher.ts) reads the configured feeds in sequence. The [parser](../src/services/feedService.ts) skips undated and out-of-window entries. A feed that fails to parse contributes no items. The worker continues with the remaining feeds.
2. **Identify.** The [data layer](../src/dao/db.ts) hashes the URL, a hyphen and the title with SHA-256. A repeated URL and title produce the same article ID. A changed headline or a different URL produces another ID. For duplicates, the in-window cached record wins so its summary survives.
3. **Select.** The worker sorts candidates newest first. The [AI service](../src/services/aiService.ts) sends numbered titles, topics and exclusions to Groq. It maps the returned numbers back to known articles, attaches keywords and removes repeated IDs. The short numbers are valid only for that request.
4. **Publish.** The [news service](../src/services/newsService.ts) replaces the Redis hash with the ranked selection. The home page sorts the stored articles by publication date. A new AI Top 5 request ranks this stored set and preserves the model's order. It cannot retrieve a story omitted by the refresh.
5. **Summarize.** The [queue](../src/workers/summaryMaker.ts) skips stored summaries. For each missing summary, [Playwright](../src/services/scrapingService.ts) opens the article and extracts up to 12,000 characters from the first matching content element or the body. Groq receives that text. The [formatter](../src/services/summaryFormat.ts) requires an issue, omits empty optional fields and stores the result as newline-separated bullets.
6. **Display.** The [server](../src/app.ts) renders the initial table. The [browser script](../src/resources/script.js) polls for pending summaries about every four seconds, updates cells by ID and builds the Excel file locally. Reload to pick up a changed article list.

For example, if two feeds publish the same URL with the same title, the worker keeps one record. When an analyst applies a limit of three and then requests AI Top 5, the ranking considers the entire stored feed. The export contains the returned ranked selection.

## What survives a restart?

| State | Location | Lifetime |
| --- | --- | --- |
| Published articles | Upstash Redis hash | Each article ID maps to JSON with title, URL, publication timestamp, keywords and optional summary. Refresh replaces the selection. |
| Summary progress | Bun process | Each ID is queued, generating, ready or failed. Restart reconstructs the queue from Redis and retries missing work. |
| AI Top 5 | Bun process | Cached by the ordered list of stored IDs. A different list or a restart causes a new ranking. |
| Visible rows and column visibility | Browser tab | Apply, Reset and Show/Hide operate on the loaded rows. The initial `?count=3` query limits the view. |

The initial refresh normally completes before the HTTP listener starts. Later refreshes wait for queued writes and skip overlapping timer ticks. A failed ranking or empty model result leaves the previous feed intact. Without cached data, the app uses recent candidates instead. If there are no candidates, it leaves storage unchanged.

The Redis replacement uses separate delete and write calls. An interrupted write can leave an empty key. A process-local queue cannot coordinate separate instances. Use one writer per key unless you add distributed coordination.

## HTTP interface

| Request | Successful result | Failure or limit |
| --- | --- | --- |
| `GET /` | HTML with the current articles | A cached feed may be older than the active window. |
| `GET /health` | JSON with `status` and `timestamp` | Tests the HTTP listener only. |
| `POST /api/top` | Ordered JSON array of up to five IDs | HTTP 503 on an incomplete or failed ranking. The UI keeps its selection. |
| `GET /api/summaries` | Object keyed by article ID with `status` and optional `summary` | Snapshot of this process. |
| `POST /api/summaries` | Updated snapshot after queuing failed IDs | HTTP 400 for malformed input and 409 during a refresh. Unknown or already active IDs are ignored. |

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

The service opens publisher-controlled links and sends text to a third-party model. Review source URLs and data-sharing requirements before adding feeds. Treat model output as a reading aid. Verify versions, exploitation claims and mitigations at the original link. The app has no built-in authentication for these endpoints. Restrict access at the hosting layer if the feed is private or AI usage must be controlled.

The current implementation uses configured RSS feeds and an optional email digest. Dark-web monitoring, source credibility scores, trend dashboards and chat notifications remain outside the implemented workflow.
