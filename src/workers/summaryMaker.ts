import { quota } from "../services/quota";
import { counters, log } from "../telemetry";
import type { News } from "../dao/db";

type SummaryState = { status: "queued" | "generating" | "failed" | "ready"; summary?: string };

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
            const summary =
                quota.remaining() > 90
                    ? undefined
                    : await Promise.resolve()
                          .then(() => this.generate(article))
                          .catch(() => undefined);
            if (summary) {
                this.states.set(id, { status: "ready", summary });
                return;
            }

            counters.summaryFailures++;
            log("summary.failed", { id });
            this.states.set(id, { status: "failed" });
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
