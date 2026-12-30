# Configure the feed

[Home](../README.md) · [Runtime](architecture.md) · [Operations](operations.md)

The app reads [config.yaml](../config.yaml) from the working directory on startup. Restart after editing it. The Docker image includes this file, so rebuild the image for YAML changes. The [Zod schema](../src/configs/schema.ts) defines the accepted keys.

## Startup check

After installing dependencies and setting the [environment](#environment), run this from the repository root to exercise the same validation as the server. It reads local settings without starting a refresh, sending email or spending model quota.

```sh
bun -e 'await import("./src/configs/configProvider.ts"); console.log("Configuration valid")'
```

Correct any reported fields before restarting. This check covers the shape of the settings. Verify storage access separately with `/health/ready` and check the first ranking in the logs to confirm the selected provider works.

## Choose a review window

The repository currently checks BleepingComputer, Security Magazine, Hacker News, Cyber Security News and The Hacker News. Each refresh reads the items still present in those feeds. A historical range cannot recover stories that a publisher has removed.

This complete example selects a small set for a supply-chain review. Replace the dates with a period covered by your feeds. Quote ISO dates and keep one active `data_period` value.

```yaml
feeds:
  - https://www.bleepingcomputer.com/feed/
  - https://feeds.feedburner.com/TheHackersNews
topics:
  - Supply Chain Attacks
  - Dev Tool Risks
exclude_topics:
  - Security Product Marketing
data_period:
  range:
    startDate: "2026-12-01"
    endDate: "2026-12-07"
max_articles: 10
refresh_rate_minutes: 1440
request_rate_mseconds: 3000
email_notifications:
  enabled: false
  cron: "21 17 * * 3"
```

**Upgrading an existing configuration?** Rename `excluded_topics` to `exclude_topics`. Unknown keys now stop startup so a misspelling cannot silently disable filtering. Ranking uses topic descriptions as model guidance. Verify results against the source.

| YAML field | When omitted | Checked-in behavior |
| --- | --- | --- |
| `feeds` | Required | Five active feeds. Use trusted sources because Chromium follows article links. |
| `topics` | Required | Nonempty list of security interests. |
| `exclude_topics` | Empty list | The repository excludes seven categories including marketing and training. |
| `data_period` | Required | `previous_week` |
| `max_articles` | 10 | Up to 10 articles per successful ranking. Allowed range 1–100. A cached fallback can retain an earlier size. |
| `ai_model` | `qwen/qwen3.8-27b` | Shared by feed ranking, AI Top 5 and summaries. |
| `refresh_rate_minutes` | 60 | 1440 minutes between attempts. Allowed range 1–35791 to fit the timer. |
| `request_rate_mseconds` | 1000 | 3000 milliseconds before each article download. Allowed range 0–60000. |
| `email_notifications` | Disabled | Disabled. Review the recipients before enabling. |

### Date boundaries

The [date helper](../src/configs/schema.ts) uses server-local calendar days. All windows include the starting midnight and exclude midnight after the last day. RSS items and cached records use the same boundaries.

- `today` covers the full local day, including daylight saving changes.
- `this_week` and `previous_week` run from Sunday through the end of Saturday.
- `range` requires both dates in ISO format. December 1 through December 7 includes December 7 in full. If migrating an older configuration that used the following midnight, move the end date back one day.

## Environment

Use [.env.example](../.env.example) locally. Configure the corresponding environment values separately on each Render service. Credentials belong in the service environment. The Docker build excludes local environment files.

### Choose an AI provider

Bun reads `.env` at startup. Choose one profile below and restart the process after editing. Set the same variables through the hosting platform for deployments. Missing settings for an explicitly selected provider fail startup. Errors identify the affected variables without printing their contents.

| `AI_PROVIDER` | Required settings | Behavior |
| --- | --- | --- |
| `local` | None | Rank titles by literal topic matches, demote exclusion matches and break ties by recency. Show a relevant sentence from RSS or article text with a Source label. No model calls. |
| `groq` | `GROQ_API_KEY` | Use Groq structured output with `AI_MODEL`, then `GROQ_MODEL`, then the YAML model as the order of preference. |
| `openai-compatible` | `AI_BASE_URL`, `AI_MODEL` | Chat Completions with JSON Schema support. Set `AI_API_KEY` for bearer authentication or omit it for an unauthenticated local server. |
| `foundry` | `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Azure OpenAI v1 Chat Completions with an API key and deployment name. |

With no explicit choice, a nonblank `GROQ_API_KEY` selects Groq and a clean environment selects local processing. Specify the provider when using generic endpoint settings. Switching providers does not copy credentials between them. The app logs the active provider and storage names at startup.

#### Microsoft Foundry

Use the [Azure OpenAI v1 endpoint](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle) and the **deployment name** from your resource. Choose a deployment that supports Chat Completions and structured outputs. This profile uses the `api-key` header. The adapter uses `max_completion_tokens` and keeps [unsupported schema bounds](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/structured-outputs) in local Zod validation. It does not acquire Microsoft Entra tokens or support legacy dated deployment URLs.

```dotenv
AI_PROVIDER=foundry
AI_BASE_URL=https://your-resource.openai.azure.com/openai/v1
AI_MODEL=your-deployment-name
AI_API_KEY=replace-locally
```

#### Custom model server

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://127.0.0.1:11434/v1
AI_MODEL=your-model-id
AI_HEADERS_JSON='{"X-Team":"security"}'
```

Start the model server separately and use a model it already serves. The app appends `/chat/completions`. The base URL identifies an HTTP API, not a local weights file. Use HTTPS except on loopback. Inside a container, loopback points to that container. Credentials, query strings and fragments are rejected in the URL. Model requests to compatible endpoints reject redirects.

Use `AI_HEADERS_JSON` for optional custom `X-*` string headers on compatible or Foundry requests. For example, a gateway might require `X-Project-ID`. Only explicitly configured headers are sent. Unrelated environment variables stay out of requests. Keep header values private. Set `AI_SUMMARY_FALLBACK_MODEL` to an optional second model or deployment on the **same endpoint** for a rejected summary. A rate limit does not switch providers. See [offline and live evaluations](evaluations.md).

### Choose storage

| `STORAGE_PROVIDER` | Configuration | When to use it |
| --- | --- | --- |
| `sqlite` | `SQLITE_PATH=./news.sqlite` by default | One app with a writable persistent directory. Use a separate file per environment. |
| `redis` | `REDIS_URL` and an environment-specific `REDIS_KEY` | A writable Redis-compatible endpoint with scripting enabled. |

With no explicit choice, a nonblank `REDIS_URL` selects Redis. Otherwise the app opens SQLite with Bun's built-in driver. SQLite uses transactions and WAL mode. Mount the directory containing the database and its journal files on a durable volume. Stop the app before copying the database or use SQLite's backup tools. Switching storage starts with the selected store's own data. There is no automatic cross-store migration. Switch back to the original settings to read the old feed.

### Redis connection

Use the native TCP connection string from your Redis service. The application uses Bun's built-in client. No vendor SDK or REST token is required.

```dotenv
STORAGE_PROVIDER=redis
REDIS_URL=redis://127.0.0.1:6379/0
REDIS_KEY=news-local
```

For hosted services use TLS and replace the example credentials privately. Percent-encode reserved characters in credentials. The optional numeric path selects a database when supported by the server.

```dotenv
STORAGE_PROVIDER=redis
REDIS_URL=rediss://default:password@redis.example.org:6380/0
REDIS_KEY=news-test
```

- Set `REDIS_KEY=news-prd` for production. The default is `news-local`. Each instance uses its root hash and related `<root>:v2:*` keys. Give one writer access to each root.
- Set `STORAGE_PROVIDER=redis` explicitly on hosted services so a missing URL fails startup. Old REST settings are ignored. See [switching databases](operations.md#redis-migration-and-rollback).
- Use a single writable endpoint supporting `EVAL`, `GET`, `MGET`, `SET` with `EX` and `PXAT`, `HGET`, `HSET`, `PERSIST`, `EXPIRE` and `DEL`. The client may also require authentication and database selection. Multi-key operations must run together on one shard. The app does not discover cluster nodes or Sentinel primaries.
- The storage suite has been exercised on Redis 7 and Valkey 8. HTTP-only endpoints are unsupported. Never log the connection URL or include it in a PR.

### Other settings

| Name | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Authorizes ranking and summaries. |
| `GROQ_SUMMARY_FALLBACK_MODEL` | Optional second Groq model for a rejected summary. Choose a different model with structured output support. Leave unset to avoid an extra generation. Provider rate limits never trigger a model switch. |
| `GROQ_MODEL` | Overrides `ai_model` when nonblank. Choose a model available to the account that supports structured responses. |
| `AI_TIMEOUT_MS` | Ranking and summary generation timeout per call in milliseconds. Defaults to 45000. Use 1000–300000 for slower local models. |
| `USE_CACHED_FEED` | Defaults to `1`. Reuse a complete, fresh selection for the current review window and preferences. Set to `0` to force collection on startup. Ranking and summary caches remain active. |
| `CHROMIUM_CHANNEL` | Optional installed browser channel such as `chrome`. Leave unset in the Playwright image. |
| `PORT` | Bun HTTP port. Local examples use 3000. The Docker health check targets port 3000. |

### Optional email digest

The [mail service](../src/services/mailService.ts) sends titles and links to the configured subscribers. Set `MAIL_HOST` to the Nodemailer service identifier, `MAIL_USERNAME` to the sender account and `MAIL_PASSWORD` to its credential. If you include the email block, supply both enabled and cron even when delivery is disabled. Review the five-field cron expression and server time zone. The schema accepts digits and wildcards. The repository expression `21 17 * * 3` means Wednesday at 17:21.

The digest runs only on its schedule. A restart does not send an extra copy. The digest includes each headline, source URL and available summary. Missing summaries are omitted without initiating AI calls. Addresses are sent via BCC. Replace the existing subscriber list with intended recipients before enabling it. For local tests keep it disabled.
