import { Cron } from "croner";
import { CONFIG, ENV, REFRESH_RATE_MINUTES } from "./configs/configProvider";
import { createHandler } from "./http";
import { sendNews } from "./services/mailService";
import { repository, summarize } from "./services/newsService";
import { counters, log } from "./telemetry";
import { processor, topIds } from "./workers/newsFetcher";
import { SummaryQueue } from "./workers/summaryMaker";

const state = { refreshing: false, lastPublishedAt: null as string | null, outcome: "starting" };
const summaries = new SummaryQueue(summarize);
let stopping = false;

async function refresh(initial = false) {
    if (stopping || state.refreshing) return;
    state.refreshing = true;
    const start = Date.now();
    try {
        await summaries.idle();
        const cached = initial && ENV.USE_CACHED_FEED === "1" ? await repository.find() : [];
        state.outcome = cached.length ? "startup_cache" : await processor();
        if (state.outcome === "ranked" || state.outcome === "recent")
            state.lastPublishedAt = new Date().toISOString();
        const items = cached.length ? cached : await repository.find();
        if (!stopping) summaries.load(items);
        counters.refreshes++;
        log("refresh.completed", {
            outcome: state.outcome,
            articles: items.length,
            durationMs: Date.now() - start,
        });
    } catch {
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
    fetch: await createHandler({ read: () => repository.find(), rank: topIds, summaries, state }),
});
log("server.started", { port: ENV.PORT });
let active = refresh(true);
const timer = setInterval(() => {
    if (!state.refreshing) active = refresh();
}, 60000 * REFRESH_RATE_MINUTES);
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
