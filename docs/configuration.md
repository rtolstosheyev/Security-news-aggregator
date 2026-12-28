# Configure the feed

[Home](../README.md) · [Runtime](architecture.md) · [Operations](operations.md)

The app reads [config.yaml](../config.yaml) from the working directory on startup. Restart after editing it. The Docker image includes this file, so rebuild the image for YAML changes. The [Zod schema](../src/templates/configVallidationTemplate.ts) defines the accepted keys.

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
    endDate: "2026-12-08"
max_articles: 10
refresh_rate_minutes: 1440
request_rate_mseconds: 3000
email_notifications:
  enabled: false
  cron: "21 17 * * 3"
```

**Check the spelling of exclusions.** The checked-in file uses `excluded_topics`. The schema accepts `exclude_topics` and drops the unknown spelling. Consequently the current list is inactive. Rename that key in your configuration to enable it. Topics and exclusions guide the AI ranking and do not guarantee an exact match.

| YAML field | When omitted | Checked-in behavior |
| --- | --- | --- |
| `feeds` | Required | Five active feeds. Use trusted sources because Chromium follows article links. |
| `topics` | Required | Nonempty list of security interests. |
| `exclude_topics` | Empty list | No active exclusions with the current spelling. |
| `data_period` | Required | `previous_week` |
| `max_articles` | 20 | Up to 20 articles per successful ranking. A cached fallback can retain an earlier size. |
| `ai_model` | `qwen/qwen3.8-27b` | Shared by feed ranking, AI Top 5 and summaries. |
| `refresh_rate_minutes` | 60 | 1440 minutes between scheduled refresh attempts while the process runs. |
| `request_rate_mseconds` | 1000 | 3000 milliseconds to wait after loading an article before extracting its text. |
| `email_notifications` | Disabled | Disabled. Review the recipients before enabling. |

### Date boundaries

The [date helpers](../src/configs/configProvider.ts) use the server's local time zone. The feed filter includes both endpoints and skips entries without a publication timestamp.

- `this_week` and `previous_week` span Sunday at midnight through Saturday at midnight. Most of Saturday falls outside that interval.
- `today` currently sets both bounds to the current instant. It usually returns no new articles.
- `range` parses dates at midnight. To cover December 1 through December 7, use December 8 as the end as shown above. The exact midnight of December 8 is also included. Supply both bounds to avoid implicit dates.

## Environment

Use [.env.example](../.env.example) locally. Configure the corresponding environment values separately on each Render service. Credentials belong in the service environment. The Docker build excludes local environment files.

| Name | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Authorizes ranking and summaries. |
| `GROQ_MODEL` | Overrides `ai_model` when nonblank. Choose a model available to the account that supports structured responses. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | REST endpoint and token with permission to read and replace the selected hash. |
| `UPSTASH_REDIS_REST_KEY` | Defaults to `news`. Use `news-local` locally and `news-test` for the shared test service. Redis creates the hash on first write. |
| `USE_CACHED_FEED` | Set to `1` to skip the initial RSS refresh when a nonempty feed exists. Missing summaries still run and scheduled refreshes continue. |
| `CHROMIUM_CHANNEL` | Optional installed browser channel such as `chrome`. Leave unset in the Playwright image. |
| `PORT` | Bun HTTP port. Local examples use 3000. The Docker health check targets port 3000. |

### Optional email digest

The [mail service](../src/services/mailService.ts) sends titles and links to the configured subscribers. Set `MAIL_HOST` to the Nodemailer service identifier, `MAIL_USERNAME` to the sender account and `MAIL_PASSWORD` to its credential. If you include the email block, supply both enabled and cron even when delivery is disabled. Review the five-field cron expression and server time zone. The schema accepts digits and wildcards. The repository expression `21 17 * * 3` means Wednesday at 17:21.

**Enabling email also triggers a send during startup.** Replace the existing subscriber list with intended recipients before enabling it. For local tests keep it disabled.
