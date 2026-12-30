import { SummaryError } from "../services/summaryError";
import { quota } from "../services/quota";
import { counters, log } from "../telemetry";
import type { News } from "../dao/db";

import type { SummarySnapshot } from "../api";
type SummaryState = SummarySnapshot[string];

export class SummaryQueue {
    private articles = new Map<string, News>();
    private states = new Map<string, SummaryState>();
    private stopped = false;
    private tail = Promise.resolve();

    constructor(private generate: (article: News) => Promise<string | undefined>) {}

    load(news: News[]) {
        this.states.clear();
        this.articles = new Map(news.map((item) => [item.id, item]));
        for (const article of this.articles.values()) {
            if (article.summary) {
                this.states.set(article.id, { status: "ready", summary: article.summary });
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
                const summary = await this.generate(article);
                if (!summary) throw new SummaryError("validation");
                this.states.set(id, { status: "ready", summary });
            } catch (error) {
                const reason = error instanceof SummaryError ? error.reason : "unknown";
                counters.summaryFailures++;
                log("summary.failed", { id, reason });
                this.states.set(id, { status: "failed", reason });
            }
        });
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
