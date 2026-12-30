import { Cron } from "croner";
import { CONFIG, ENV, PROFILE, REFRESH_RATE_MINUTES } from "./configs/configProvider";
import { createHandler } from "./http";
import { sendNews } from "./services/mailService";
import { repository, summarize } from "./services/newsService";
import { counters, log } from "./telemetry";
import { fresh } from "./dao/persistence";
import { quota } from "./services/quota";
import { feedPlan, processor, topIds } from "./workers/newsFetcher";
import { SummaryQueue } from "./workers/summaryMaker";

const state = { refreshing: false, lastPublishedAt: null as string | null, outcome: "starting" };
const summaries = new SummaryQueue(summarize, repository.workers, PROFILE);
const interval = REFRESH_RATE_MINUTES * 60000;
const retryDelay = Math.min(interval, 15 * 60000);
let stopping = false;
let nextRefresh = 0;
let fingerprint = "";
quota.persist = (deadline) => repository.workers.defer(deadline);

async function refresh(initial = false) {
    if (stopping || state.refreshing) return;
    state.refreshing = true;
    const start = Date.now();
    const plan = feedPlan();
    fingerprint = plan.fingerprint;
    nextRefresh = start + retryDelay;
    try {
        await summaries.idle();
        let { meta, news } = await repository.snapshot();
        if (initial) quota.deferUntil(await repository.workers.cooldown());
        if (!meta && news.length) {
            // Preserve all valid legacy articles before selection can drop any of them.
            meta = await repository.replace(news, null, "legacy", 0);
            log("cache.migrated", { articles: news.length });
        }
        state.lastPublishedAt = meta?.publishedAt ? new Date(meta.publishedAt).toISOString() : null;
        if (
            initial &&
            ENV.USE_CACHED_FEED === "1" &&
            news.length === meta?.ids.length &&
            fresh(meta, fingerprint, interval)
        ) {
            state.outcome = "startup_cache";
        } else {
            state.outcome = await processor(news, meta, plan);
            if (state.outcome === "ranked" || state.outcome === "recent") {
                ({ meta, news } = await repository.snapshot());
                state.lastPublishedAt = meta ? new Date(meta.publishedAt).toISOString() : null;
            }
        }
        if (
            meta &&
            (state.outcome === "startup_cache" || state.outcome === "ranked" || state.outcome === "recent")
        ) {
            nextRefresh = meta.publishedAt + interval;
        }
        if (!stopping && meta) {
            const retries = await repository.workers.retries(news.filter((n) => !n.summary).map((n) => n.id));
            if (!stopping) summaries.load(news, meta, retries);
        }
        counters.refreshes++;
        log("refresh.completed", {
            outcome: state.outcome,
            articles: news.length,
            durationMs: Date.now() - start,
        });
    } catch {
        nextRefresh = Date.now() + retryDelay;
        counters.refreshFailures++;
        state.outcome = "failed";
        log("refresh.failed", { durationMs: Date.now() - start });
    } finally {
        state.refreshing = false;
    }
}

const server = Bun.serve({
    port: ENV.PORT,
    maxRequestBodySize: 16384,
    fetch: await createHandler({
        local: ENV.AI_PROVIDER === "local",
        read: (bypass) => repository.find(bypass),
        rank: topIds,
        summaries,
        state,
    }),
});
log("server.started", { port: ENV.PORT, ai: ENV.AI_PROVIDER, storage: ENV.STORAGE_PROVIDER });
let active = refresh(true);
const timer = setInterval(() => {
    if (state.refreshing || stopping) return;
    if (Date.now() >= nextRefresh || fingerprint !== feedPlan().fingerprint) active = refresh();
    else summaries.retryDue();
}, 60000);
const mail = CONFIG.email_notifications;
const cron = mail.enabled
    ? new Cron(mail.cron, async () => {
          try {
              await sendNews();
          } catch {
              log("mail.failed");
          }
      })
    : undefined;

async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    cron?.stop();
    summaries.stop();
    log("server.stopping");
    const deadline = setTimeout(() => process.exit(1), 25000);
    await Promise.all([server.stop(), active, summaries.idle()]);
    clearTimeout(deadline);
    process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
