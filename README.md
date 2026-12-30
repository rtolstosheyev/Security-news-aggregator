<div align="center">

<img src="src/resources/favicon.svg" width="72" alt="">

# Security News Aggregator

**Turn cybersecurity RSS feeds into a weekly briefing your team can verify and share.**

[![Release 0.2.2](https://img.shields.io/badge/release-0.2.2-185ABD)](https://github.com/rtolstosheyev/Security-news-aggregator/tree/0.2.2)
[![CI on develop](https://github.com/rtolstosheyev/Security-news-aggregator/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/rtolstosheyev/Security-news-aggregator/actions/workflows/ci.yml?query=branch%3Adevelop)
[![Bun 1.5.0](https://img.shields.io/badge/Bun-1.5.0-14151a?logo=bun)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[Try the demo](https://test-security-news-aggregator.onrender.com/) · [Quick start](#quick-start) · [User guide](docs/usage.md) · [API](docs/architecture.md#http-interface) · [Contributing](#contributing)

</div>

![Two security stories with linked headlines, topic tags and summaries organized by issue, impact and action](docs/screenshots/article-summaries.png)

*Example briefing with synthetic articles. The [Render demo](https://test-security-news-aggregator.onrender.com/) is for testing only. It can take a moment to wake up after [15 minutes of inactivity](https://render.com/docs/free).*

## What it does

- **Curate your feed.** Choose RSS sources, topics, exclusions and a date range in [config.yaml](config.yaml). The app deduplicates stories by URL and ranks headlines against your interests.
- **Triage stories.** Browse the newest articles or use **Top 5** (**AI Top 5** with a model) to rank the full selection, even when the visible list is filtered.
- **Check the evidence.** Local mode shows a relevant source sentence. Model-generated summaries highlight the issue, impact and recommended action when the source supports them. Open the original article to verify a claim before acting.
- **Share a briefing.** Export the visible rows to Excel in the order shown, including keywords, available summaries and source links.
- **Resume after a restart.** The configured store keeps the current feed, saved summaries and retry state. You can still browse and export cached results during a provider cooldown.

<details>
<summary>Preview the full feed and mobile dark mode</summary>

![Desktop feed with summaries hidden](docs/screenshots/latest-feed.png)

<img src="docs/screenshots/mobile-dark.png" width="320" alt="Two articles with summaries in mobile dark mode">

</details>

## Quick start

You can run the app with [Bun 1.5.0](https://bun.sh/) and Chromium. A fresh checkout uses SQLite, local topic matching and source excerpts. It needs internet access to fetch RSS feeds and article pages. No model account or hosted database is required.

### 1. Install the app

```sh
git clone --branch develop https://github.com/rtolstosheyev/Security-news-aggregator.git
cd Security-news-aggregator
bun install --frozen-lockfile
cp -n .env.example .env
```

### 2. Choose how to process and store stories

For a first run, leave the example unchanged. To force local processing even when cloud credentials are present, set these values in `.env`.

```dotenv
AI_PROVIDER=local
STORAGE_PROVIDER=sqlite
SQLITE_PATH=./news.sqlite
```

| Choose independently | Options |
| --- | --- |
| Ranking and summaries | Local processing, native AI providers, gateways or a compatible model server |
| Persistence | SQLite on a writable disk or [Redis-compatible storage](docs/configuration.md#redis-connection) over TCP or TLS |

Use `AI_PROVIDER`, `AI_MODEL` and `AI_API_KEY` to select OpenAI, Anthropic, Google Gemini, Mistral, Cohere, Groq, DeepSeek or xAI. Microsoft Foundry, Amazon Bedrock, Vertex AI, Vercel AI Gateway and OpenAI-compatible endpoints are also supported. See the [provider matrix and authentication examples](docs/configuration.md#choose-an-ai-provider).

Set `REDIS_URL` to connect to Redis or Valkey. Use a native connection string and set `REDIS_KEY` separately for each environment. Keep the SQLite file on persistent storage if the feed must survive container replacement.

### 3. Start the server

```sh
bun run styles
bunx playwright install --only-shell chromium
bun run src/app.ts
```

Open [localhost:3000](http://localhost:3000/). The server starts while the first feed is being collected. [Readiness](http://localhost:3000/health/ready) returns HTTP 200 once the configured store can serve articles.

Chromium extracts text from downloaded articles with page scripts disabled. If Chrome is already installed, skip the browser installation and start with `CHROMIUM_CHANNEL=chrome bun run src/app.ts`. On Linux, add `--with-deps` to the Playwright install command if needed.

## Customize your briefing

The default configuration checks five feeds daily and selects up to 10 articles from the previous week. For a smaller daily review, change these two values in [config.yaml](config.yaml) and restart the server.

```yaml
data_period: today
max_articles: 5
```

When a model is enabled, ranking and new summaries share its quota. Filtering, reading saved summaries and exporting to Excel use no AI requests. See [quota and retry behavior](docs/operations.md#provider-quota-and-retries).

## Documentation

| Guide | What's inside |
| --- | --- |
| [User guide](docs/usage.md) | Filters, summary labels, keyboard navigation and exports |
| [Configuration](docs/configuration.md) | Feed sources, date windows, models and email notifications |
| [Architecture and API](docs/architecture.md) | Article processing, SQLite and Redis, HTTP endpoints and trust boundaries |
| [Operations](docs/operations.md) | Docker, GitHub Actions, Render deployments and troubleshooting |
| [AI evaluations](docs/evaluations.md) | Offline regression tests and optional live model comparisons |
| [Roadmap](docs/roadmap.md) | Proposed improvements and how to verify them |

<details>
<summary>Explore the data flow</summary>

![RSS collection, ranking, background summaries and export](docs/diagrams/overview.svg)

[Editable Draw.io diagram](docs/diagrams/overview.drawio)

</details>

## Releases

**[0.2.2](https://github.com/rtolstosheyev/Security-news-aggregator/tree/0.2.2)** adds local processing, configurable AI providers, SQLite and native Redis connections. When upgrading, move the model setting from YAML to `AI_MODEL` and review the [new environment settings](docs/configuration.md#environment) before restarting.

A push to `develop` publishes a unique `test-<run-id>-<attempt>-<commit>` image. CI checks the registry digest against the build result and deploys test by digest. Merging into `master` runs verification only. Push a new numeric Git tag on a commit in `master` to publish the matching container version and deploy its digest to production.

```sh
docker pull ghcr.io/rtolstosheyev/security-news-aggregator:0.2.2
```

[Version history](https://github.com/rtolstosheyev/Security-news-aggregator/tags) · [Release and rollback guide](docs/operations.md#release-checklist) · [Delivery diagram](docs/diagrams/delivery.svg)

## Contributing

Create a branch from `develop`. After installing dependencies and Chromium, run the checks from the repository root.

```sh
bun run check
bun run coverage
bun audit
docker build -t security-news:local .
```

The browser tests use fixtures. CI also runs the Redis integration tests against a temporary database. For visual changes, run `bun run screenshots` and review the generated images.

Open a pull request against `develop` with a description of the change and how you tested it. The [release checklist](docs/operations.md#release-checklist) covers promotion to `master`.
