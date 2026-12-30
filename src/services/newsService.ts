import { z } from "zod";
import { digest, type Publication } from "../dao/persistence";
import { articleId } from "../articleId";
import { SummaryError } from "./summaryError";
import { Redis } from "@upstash/redis";
import { SQLiteStore } from "../dao/sqlite";
import { UpstashStore } from "../dao/upstash";
import { localRanking } from "./provider";
import { ENV, PROFILE, provider } from "../configs/configProvider";
import { KVRepository, type News } from "../dao/db";
import { complete } from "./aiService";
import { initTemplate, reducedTemplate } from "../templates/aiTemplates";
import { summarizeArticle } from "./scrapingService";

function storage() {
    if (ENV.STORAGE_PROVIDER === "sqlite") return new SQLiteStore(ENV.SQLITE_PATH);
    if (!ENV.UPSTASH_REDIS_REST_TOKEN || !ENV.UPSTASH_REDIS_REST_URL)
        throw new Error("Missing Upstash credentials");
    return new UpstashStore(
        new Redis({
            url: ENV.UPSTASH_REDIS_REST_URL,
            token: ENV.UPSTASH_REDIS_REST_TOKEN,
            signal: () => AbortSignal.timeout(10000),
            retry: { retries: 1 },
        }),
    );
}
export const repository = new KVRepository(
    storage(),
    ENV.STORAGE_PROVIDER === "sqlite" ? "feed" : ENV.UPSTASH_REDIS_REST_KEY,
    PROFILE,
);

export async function rank(
    news: News[],
    topics: string,
    excluded: string,
    limit: number,
    model: string,
    top = false,
) {
    if (!news.length) return [];
    const size = Math.min(limit, news.length);
    const selectedProvider = provider;
    if (!selectedProvider) return localRanking(news, topics, excluded, size);
    const template = top ? reducedTemplate : initTemplate;
    const key = digest([
        PROFILE,
        template("", topics, excluded, size),
        model,
        news.map((n) => [n.id, n.title]),
    ]);
    const byId = new Map(news.map((item) => [item.id, item]));
    const schema = z
        .array(z.object({ id: articleId, keywords: z.array(z.string()) }))
        .min(top ? size : 1)
        .max(size)
        .refine(
            (rows) =>
                new Set(rows.map((n) => n.id)).size === rows.length && rows.every((n) => byId.has(n.id)),
        );
    const rows = await repository.workers.ranking(key, schema, async () => {
        const result = await complete(
            news,
            topics,
            excluded,
            size,
            selectedProvider(model),
            template,
            ENV.AI_TIMEOUT_MS,
        );
        return result.map(({ id, keywords }) => ({ id, keywords }));
    });
    return rows.flatMap(({ id, keywords }) => {
        const item = byId.get(id);
        return item ? [{ ...item, keywords }] : [];
    });
}

export async function summarize(article: News, meta?: Publication) {
    const summary = await summarizeArticle(article);
    if (summary) {
        try {
            if (!meta) throw new SummaryError("storage");
            await repository.saveSummary(article, summary, meta);
        } catch {
            throw new SummaryError("storage");
        }
    }
    return summary;
}
