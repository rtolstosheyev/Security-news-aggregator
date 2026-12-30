import { SummaryError } from "../services/summaryError";
import { quota } from "../services/quota";
import { counters, log } from "../telemetry";
import { summaryVersion } from "../dao/db";
import type { Publication, Retry, WorkerStore } from "../dao/persistence";
import type { News } from "../dao/db";

import type { SummarySnapshot } from "../api";
type SummaryState = SummarySnapshot[string];

export class SummaryQueue {
    private articles = new Map<string, News>();
    private states = new Map<string, SummaryState>();
    private stopped = false;
    private tail = Promise.resolve();

    private failures = new Map<string, Retry>();
    private publication: Publication | undefined;
    constructor(
        private generate: (article: News, meta?: Publication) => Promise<string | undefined>,
        private store?: WorkerStore,
        private profile = "",
    ) {}

    load(news: News[], meta?: Publication, failures = new Map<string, Retry>()) {
        this.publication = meta;
        this.failures = failures;
        this.states.clear();
        this.articles = new Map(news.map((item) => [item.id, item]));
        for (const article of this.articles.values()) {
            const retry = this.failures.get(article.id);
            if (retry && retry.version !== summaryVersion(article, this.profile))
                this.failures.delete(article.id);
            if (article.summary) {
                this.failures.delete(article.id);
                this.states.set(article.id, { status: "ready", summary: article.summary });
            } else if (retry && this.failures.has(article.id) && retry.nextAt > Date.now()) {
                this.states.set(article.id, { status: "failed", reason: retry.reason });
            } else {
                this.enqueue(article);
            }
        }
    }

    private enqueue(article: News) {
        const { id } = article;
        this.states.set(id, { status: "queued" });
        this.tail = this.tail.then(async () => {
            if (this.stopped) return;
            this.states.set(id, { status: "generating" });
            try {
                if (quota.remaining() > 90) throw new SummaryError("quota");
                const summary = await this.generate(article, this.publication);
                if (!summary) throw new SummaryError("validation");
                this.failures.delete(id);
                this.states.set(id, { status: "ready", summary });
            } catch (error) {
                const reason = error instanceof SummaryError ? error.reason : "unknown";
                counters.summaryFailures++;
                const attempts = (this.failures.get(id)?.attempts ?? 0) + 1;
                const delay = Math.min(86400, 300 * 2 ** Math.min(9, attempts - 1));
                const retry = {
                    attempts,
                    reason,
                    version: summaryVersion(article, this.profile),
                    nextAt: Date.now() + 1000 * Math.max(delay, quota.remaining()),
                };
                this.failures.set(id, retry);
                try {
                    await this.store?.failed(id, retry);
                } catch {
                    log("retry.persistence_failed", { id });
                }
                log("summary.failed", { id, reason, attempts, nextAt: retry.nextAt });
                this.states.set(id, { status: "failed", reason });
            }
        });
    }

    retryDue(now = Date.now()) {
        if (this.stopped || quota.remaining()) return;
        this.retry([...this.failures].filter(([, state]) => state.nextAt <= now).map(([id]) => id));
    }

    retry(ids: string[]) {
        for (const id of ids) {
            const item = this.articles.get(id);
            if (item && this.states.get(id)?.status === "failed") this.enqueue(item);
        }
    }

    snapshot() {
        return Object.fromEntries(this.states);
    }

    stop() {
        this.stopped = true;
    }

    idle() {
        return this.tail;
    }
}
