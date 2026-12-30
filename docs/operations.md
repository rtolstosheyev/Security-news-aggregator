# Build, release and troubleshoot

[Home](../README.md) · [Configuration](configuration.md) · [Architecture](architecture.md)

![Pull request checks, pushes, GHCR image tags and separate Render services and Redis keys](diagrams/delivery.svg)

[Editable delivery diagram](diagrams/delivery.drawio) · [CI workflow](../.github/workflows/ci.yml) · [Reusable deployment workflow](../.github/workflows/deploy.yml)

## Provider selection

Check the `ai` and `storage` fields of the `server.started` log. [Provider configuration](configuration.md#choose-an-ai-provider) lists native SDKs, gateway profiles, custom servers and local mode. The hosted release examples below assume a [native Redis connection](configuration.md#redis-connection). To keep hosted deployments from silently switching to local processing when credentials are removed, set `AI_PROVIDER` and `STORAGE_PROVIDER` explicitly. For Groq, set `AI_PROVIDER=groq`, `AI_API_KEY` and `AI_MODEL`. Remove the old `ai_model` field from custom YAML files before starting the new version. SQLite needs a writable persistent directory across deploys.

## Render availability

The hosted Render deployment is for testing only. The production label below identifies the release path and does not guarantee continuous availability.

[Render Free web services](https://render.com/docs/free) sleep after 15 minutes without incoming traffic. While the process is asleep, scheduled feed refreshes, summary generation and email jobs cannot run. After an idle period, allow time for startup, then check `/health` and the article dates. Use an always-on instance if scheduled work must run without visitors.

## Release checklist

The [workflow](../.github/workflows/ci.yml) publishes to `ghcr.io/rtolstosheyev/security-news-aggregator`. The [release guard](../.github/scripts/release.sh) checks the source commit before publication and again before deployment.

| Event | GHCR image tags | Render hook | Redis root |
| --- | --- | --- | --- |
| Pull request to either branch | Build check only | None | Disposable CI database |
| Push to `develop` | `test-<run-id>-<attempt>-<full commit>` | `RENDER_WEBHOOK_DEPLOY_TEST` | `news-test` |
| Push to `master` | Build check only | None | Disposable CI database |
| New numeric release tag on a commit in `master` | Exact version and `sha-<full commit>` | `RENDER_WEBHOOK_DEPLOY` | `news-prd` |
| Weekly schedule | Security scans only | None | None |

### Prepare and release a version

1. Merge into `develop` and check **Verify and publish**. Match the digest in the deployment job summary to the test service's Render Events. Wait for **Live**, then check readiness, article dates, AI Top 5, summary progress and Excel export.
2. Open a PR from `develop` to `master`. Inspect the diff, dependency review, CodeQL, test results and Docker build. Merge and wait for the `master` checks. Production stays on the previous release.
3. Choose a new, increasing `MAJOR.MINOR.PATCH` version. Review the remote commit before tagging. Set `VERSION` to an unused version higher than the last release. Review the commit and tags before running the second block. Pushing the tag starts production delivery.

   ```sh
   git fetch origin master --tags
   git log -1 --oneline origin/master
   git tag --sort=-version:refname | head -5
   ```

   ```sh
   git tag -a "${VERSION:?Set VERSION to a new release number}" origin/master -m "Release $VERSION" &&
     git push origin "refs/tags/$VERSION"
   ```

4. Push one tag at a time. Publishing a GitHub Release page for an existing tag does not trigger a second build. The tag must contain three numeric components without leading zeroes, a `v` prefix or a prerelease suffix. The commit must be reachable from `master`. A lower version can be published but cannot replace a newer release on Render. Delete and force-update events do not publish.
5. Check the versioned image, digest, SBOM and provenance in GHCR. Verify the production Render event for that digest, then repeat the test smoke checks. Hook acceptance only confirms receipt. Inspect `/health/live`, `/health/ready` and `/metrics` separately.

### Render configuration and rollback

Use image-backed services pointing to the same GHCR repository. Give Render pull access and store each service's **plain** deploy hook in the corresponding Actions secret. Remove any existing `imgURL` or `ref` override from the hook. The workflow supplies the [Render image override](https://render.com/docs/deploy-hooks) as a URL-encoded `ghcr.io/rtolstosheyev/security-news-aggregator@sha256:…`. Both environments deploy the build's digest even if another run moves a tag. For manual deployments, pin each service to a known-good digest in Render. The hook override applies to a single deployment. Old `latest` and `stable` aliases no longer advance. Disable any independent branch-based production deployment.

For a manual test rollout, open the successful `develop` run and copy the full `ghcr.io/rtolstosheyev/security-news-aggregator@sha256:…` reference from the deployment summary. In the test service’s Render settings, check the saved image URL before starting a manual deploy. If it still ends with `:latest`, replace it with the verified reference. Match the requested image reference in Render Events with the job summary. The registry tag identifies the run, while the digest pins the image content.

**Set the Redis key on each service separately.** Two keys in the same database separate records but share credentials and quotas. Keep hook URLs and tokens out of logs. Restrict release tag creation, updates and deletion to trusted maintainers using GitHub rulesets. The workflow on the tagged commit determines what runs.

If a hook fails after publication, rerun the failed deployment job. A full rerun can reuse a previously published version. Never move a released tag. For an emergency rollback select the previous known-good digest in Render, check [Redis compatibility](#redis-migration-and-rollback), then ship a fix with a higher version. Test the policy locally with `bash .github/scripts/test-release.sh`.

### Initial tags

- `0.1.0` marks `d559e1c`, the production commit before PR #143. This is a historical Git tag with no corresponding versioned container.
- `0.2.0` marks `8677410`, the PR #143 merge. The [one-time registry job](https://github.com/rtolstosheyev/Security-news-aggregator/actions/runs/52731520326) assigned the existing merge image the same version and verified digest equality. Neither historical tag triggered a new deployment.

## Checks and permissions

| Check | Coverage | What to inspect |
| --- | --- | --- |
| Verification | Frozen Bun install, Biome lint and formatting, Knip, TypeScript, Playwright Chromium and test coverage. PRs and master pushes also build the Docker image. | Inspect the first failed step. Tests cover configuration, calendar windows, feed parsing, HTTP limits, queue behavior, browser controls and export. |
| CodeQL static analysis | JavaScript/TypeScript and Actions workflows | Review code scanning alerts. A successful analysis job means the scan ran. Configure repository rulesets if findings should block merges. |
| Dependency Review | Dependency changes in PRs | Requires the GitHub dependency graph. High and critical findings fail the job. |
| Bun audit | Lockfile dependencies on PRs, branch pushes, release tags and scheduled scans | The workflow checks high and critical severity. Run `bun audit` locally for all severities. |
| Dependabot | [Weekly updates](../.github/dependabot.yml) for Bun, Docker and GitHub Actions | Review changes and keep the Playwright package and container version aligned. |

The scheduled workflow runs Mondays at 05:17 UTC once the workflow is on the default branch. It runs the scans and audit without publishing. PRs also skip publication and deployment. The publish job uses the built-in `GITHUB_TOKEN` with `packages: write`. The package must allow the repository to publish. Render needs separate pull access for private images.

## Monitor the running process

Use the existing Render logs and HTTP endpoints. No extra storage or telemetry service is required.

```sh
curl -fsS http://localhost:3000/health/live
curl -sS http://localhost:3000/health/ready
curl -fsS http://localhost:3000/metrics
```

- **Liveness** reports that Bun responds. **Readiness** reads the active store and requires at least one valid article. A cached feed may be ready while a refresh is failing.
- **Metrics** show refresh outcome, queue depth, errors, rate limits and token totals for successful model calls. The endpoint returns JSON and omits article text, credentials and subscriber addresses. Counters reset on process restart. The stored `lastPublishedAt` survives restarts. It is null until a publication timestamp is available.
- **Logs** are JSON events. Check `feed.failed` for failing hosts, `ranking.failed` for fallback, and `refresh.completed` for duration, outcome and count. The outcomes `startup_cache`, `cached` and `no_candidates` retain the existing selection. The outcome `recent` indicates a cold start without AI ranking.
- **Shutdown** stops new work on SIGTERM or SIGINT. The process allows up to 25 seconds for active work before terminating. Missing summaries are rebuilt from the configured store on the next launch.
- **Image metadata** identifies each test build by run ID, attempt and full commit. The publish job verifies the single test tag resolves to the build digest before calling Render. A rerun that rebuilds the image gets a new tag. Production releases carry both a version and a commit SHA tag. BuildKit emits an SBOM and minimal provenance on publication. Use the pushed digest when identifying a release.

Run `bun run check` for static checks, `bun run format` to apply formatting, and `bun run coverage` to inspect coverage of modules loaded by the tests. The browser test can use `CHROMIUM_CHANNEL=chrome bun run coverage` if Chrome is already installed.

### Reading the counters

Compare two samples from the same process. A decrease in `uptimeSeconds` indicates a restart. Use the [counter definitions](../src/telemetry.ts) when adding diagnostics.

| Signal | How to interpret a change |
| --- | --- |
| `refreshes`, `refreshFailures`, `feedFailures` | One source can fail while a refresh succeeds. Check the host in `feed.failed` before investigating Redis. |
| `rankingFallbacks`, `summaryFailures` | Check whether the published selection changed and which rows need a retry. |
| `rateLimited` | A local request budget was exhausted. Check `ai.limited` separately for provider throttling. |
| `aiCalls`, `inputTokens`, `outputTokens` | Successful calls and reported usage for this process. Failed attempts and other deployments can also consume provider quota. |

## Redis migration and rollback

1. Set `STORAGE_PROVIDER=redis`, the native `REDIS_URL` and the correct `REDIS_KEY` on each service before deploying. Keep `news-test` and `news-prd` separate. Replace REST credentials with a connection URI from the provider. A REST token may differ from the database password.
2. Stop other writers using the same key. The app reads the configured root only. No automatic import runs. To move to another server, either start with an empty root and allow a fresh collection or transfer the root and all its `:v2:*` records together, preserving expiry times.
3. Check `server.started` for `storage=redis`, then inspect `refresh.completed`, readiness and article dates. Verify a fresh restart reports `startup_cache`. Confirm that missing summaries resume and completed records are reused.
4. For rollback, stop new writers and restore the previous image and its matching connection settings. Keep the old database available until you have verified the new service.

The CI verification job runs [persistence tests](../tests/persistence.test.ts) against a disposable Redis container. For local testing, start a disposable Redis on loopback and pass its port with `TEST_REDIS_PORT=6379 bun test tests/persistence.test.ts`. Without a port, the integration case is skipped. Never point it at a live database.

## Existing summaries after the validation update

Storage reads remove placeholder fields such as `none`, `identify` and `confirmed_losses`. A valid issue can remain visible without an action. Invalid issues and summaries with a different evidence version are treated as missing. On startup or refresh the existing queue regenerates them under the normal quota controls. This can temporarily increase usage by one generation per affected article before retries.

Automatic retries begin after five minutes and double up to 24 hours, respecting any longer provider cooldown. The running process checks once per minute. Manual retries can bypass the backoff after cooldown. Check the failed count at `/metrics` and the provider cooldown before using **Retry Summaries**. Opening the feed or reading the digest does not start regeneration.

## Diagnose missing summaries

Check `GET /api/summaries` for the failed row’s `reason` and match its ID to the `summary.failed` log. Provider error bodies and article text stay out of these diagnostics.

| Reason | What to check |
| --- | --- |
| `source` | Check the publisher and `summary.download_failed`. A timeout, HTTP 408 or 5xx gets one retry. A usable RSS description can substitute for the page after the next feed refresh. |
| `quota` | Check `aiRetryAfterSeconds` before retrying. |
| `provider` | Check the configured model or deployment name, endpoint, credentials and region. Try `AI_OUTPUT_MODE=text` for models that reject structured output. Transient errors can retry once. |
| `validation` | The generated issue failed checks and no suitable publisher excerpt was available. Review the original link. |
| `storage` | Check SQLite directory permissions and disk space or Redis write access, latency and quota. |
| `unknown` | Investigate the worker for an unexpected error. |

A **Source** row is a cached publisher excerpt. Look for `summary.excerpt` in the logs. The `summary.rss` event identifies use of the feed description. An optional second model shares the retry budget with transient provider failures. The short 429 cooldown below is handled separately.

## Provider quota and retries

![Recovery paths for feed ranking, AI Top 5 and summary retries](diagrams/recovery.svg)

[Editable recovery diagram](diagrams/recovery.drawio)

The [quota handler](../src/services/quota.ts) shares a cooldown across ranking and summaries. It accepts a delay in seconds or an HTTP date from the configured provider, adds a one-second margin and falls back to 60 seconds if the deadline is unusable. A summary can wait up to 90 seconds and retry once after a 429. Longer waits defer failed rows until their next retry time. Feed ranking and AI Top 5 skip the wait.

Groq returned HTTP 429 at **100 of 100 requests per day (RPD)** for `qwen/qwen3.8-27b` in the test organization. This is an observed provider limit. Check [your Groq limits](https://console.groq.com/settings/limits) for the current model and plan. [Groq applies limits across the organization](https://console.groq.com/docs/rate-limits). Local, test and production processes using the same organization and model can consume the same quota even with separate Redis keys.

A refresh that ranks the feed once and generates 10 new summaries takes about **11 requests** before retries. An uncached AI Top 5 ranking adds one more. Reusing saved summaries reduces this cost. The app's per-minute request limits are separate from the provider's quota.

1. Check the provider error for `RPD`. A 429 can also indicate a shorter request or token limit.
2. Check `aiRetryAfterSeconds` at `/metrics`. This is the current process's cooldown, not the remaining daily allowance. The `aiCalls` counter includes only successful calls since startup. Restarting the process does not restore provider quota.
3. Keep using the cached feed while waiting. For a long cooldown, select **Retry Summaries** after the wait to retry only failed rows. Avoid repeatedly restarting the app or refreshing the full feed.
4. To reduce future usage, lower `max_articles`, increase `refresh_rate_minutes` or set `USE_CACHED_FEED=1` for repeated local starts with a populated cache.

## Build and verify the interface

Run `bun run styles` after changing the [stylesheet](../src/resources/feed.css), page template or article components. Tailwind scans the HTML and component sources and writes the ignored `src/resources/feed.min.css` file. The server exposes it at `/feed.css`. If a page appears unstyled, rebuild and verify that URL returns CSS. For continuous edits, run `bun run styles --watch` in another terminal.

The `start`, `dev` and `coverage` scripts build styles automatically. Direct runs of `bun run src/app.ts` or `bun test tests/controls.test.ts` need the stylesheet built first. Docker compiles it in a separate build stage and copies the result into the runtime image.

[Browser tests](../tests/controls.test.ts) scan light and dark themes at 375 and 1280 pixels with axe, verify keyboard controls, check theme persistence and inspect exported values. Run `bun run screenshots` with Chromium installed to refresh the three README images using the local synthetic feed. Automated scans cover selected WCAG rules. Check reading order, announcements and focus manually with a screen reader before release.

## Reproduce the container locally

After preparing a dedicated local `.env`, run these commands from the checkout. The [Dockerfile](../Dockerfile) uses the Playwright image, copies Bun from its official image and runs as `pwuser`. Leave `CHROMIUM_CHANNEL` unset for bundled Chromium. Set the internal port to 3000 for the container health check.

```sh
docker build -t security-news:local .
docker run --rm --env-file .env -e PORT=3000 -e REDIS_KEY=news-local-docker -p 127.0.0.1:3001:3000 security-news:local
```

In another terminal run `curl -fsS http://localhost:3001/health`. The image contains the checked-in YAML. The [Docker build context](../.dockerignore) excludes local credentials, Office documents and development artifacts.

## Diagnose the first failing stage

| Symptom | Next check |
| --- | --- |
| Dependency Review returns 403 | Check **Settings → Security → Dependency graph** and Actions read permission. Check rate limits and retry the failed job after correcting access. |
| Chromium install reports unsupported Ubuntu | Compare the runner OS with the locked Playwright version. CI uses Ubuntu 24.04. Rebuild and smoke-test Chromium when upgrading. |
| GHCR login fails | Inspect the publish job token and its permissions. A separate personal GHCR token is unnecessary for this workflow. |
| Login succeeds but push reports `permission_denied: read_package` | In the GitHub package settings, grant this repository **Write** under **Manage Actions access**. Retry publication. |
| Render hook returns HTTP 400 | Check the environment-specific secret against the target service's full hook URL and review any image or ref parameters. Avoid printing the URL. |
| Render accepts the hook but the rollout fails | Inspect Render logs for that deployment's start and finish window. Confirm the image digest, environment and first fatal exception. A single RSS parse warning can be recoverable. |
| Retired model or unavailable ranking | Set `AI_MODEL` to an available model and restart. Existing records can mask a failed refresh. Check article dates and logs. |
| No articles | Check the SQLite path or Redis key, source availability, publication dates and [date boundaries](configuration.md#date-boundaries). Check whether the app started from cache. |
| Summaries are slow or failed | Inspect `/api/summaries`. One article runs at a time. Check `aiRetryAfterSeconds` for the shared provider cooldown after HTTP 429. Summary calls can wait for up to 90 seconds and retry once. For longer waits, use Retry Summaries after the cooldown. Check provider quotas, Chromium startup and publisher access, then retry failed rows. |
| Shared test data changed unexpectedly | Check all processes using the same Redis endpoint and key. Use separate local keys and avoid multiple writers. |

For a bad rollout, identify the previous healthy image digest in Render and use the service's rollback control if available. Revert the offending change through a PR to make the correction durable. Verify the feed again because rolling back code does not restore Redis data.

## Maintain the diagrams

Open an editable source in [diagrams.net](https://app.diagrams.net/) using **File → Open From → Device**. Keep the matching SVG beside it for the GitHub preview. Export the entire page with a white background, check arrow directions and labels, then commit both files.

| View | Editable source | Preview |
| --- | --- | --- |
| Analyst workflow | [overview.drawio](diagrams/overview.drawio) | [SVG](diagrams/overview.svg) |
| Runtime | [architecture.drawio](diagrams/architecture.drawio) | [SVG](diagrams/architecture.svg) |
| CI and deployment | [delivery.drawio](diagrams/delivery.drawio) | [SVG](diagrams/delivery.svg) |
| Persistence | [persistence.drawio](diagrams/persistence.drawio) | [SVG](diagrams/persistence.svg) |
| Provider recovery | [recovery.drawio](diagrams/recovery.drawio) | [SVG](diagrams/recovery.svg) |
