import { SummaryError } from "./summaryError";
import { Redis } from "@upstash/redis";
import { ENV } from "../configs/configProvider";
import { KVRepository, type News } from "../dao/db";
import { complete } from "./aiService";
import { initTemplate, reducedTemplate } from "../templates/aiTemplates";
import { summarizeArticle } from "./scrapingService";

export const repository = new KVRepository(
    new Redis({
        url: ENV.UPSTASH_REDIS_REST_URL,
        token: ENV.UPSTASH_REDIS_REST_TOKEN,
        signal: () => AbortSignal.timeout(10000),
        retry: { retries: 1 },
    }),
    ENV.UPSTASH_REDIS_REST_KEY,
);

export function rank(
    news: News[],
    topics: string,
    excluded: string,
    limit: number,
    model: string,
    top = false,
) {
    return complete(
        news,
        topics,
        excluded,
        Math.min(limit, news.length),
        model,
        top ? reducedTemplate : initTemplate,
    );
}

export async function summarize(article: News) {
    const summary = await summarizeArticle(article);
    if (summary) {
        try {
            await repository.saveNews([{ ...article, summary, summaryEvidenceChecked: true }]);
        } catch {
            throw new SummaryError("storage");
        }
    }
    return summary;
}
