import { articleId } from "../articleId";
import { log } from "../telemetry";
import type { Redis } from "@upstash/redis";
import { z } from "zod";
import { webUrl } from "../configs/schema";
import { currentSummary } from "../services/summaryFormat";

const newsSchema = z.object({
    id: articleId,
    title: z.string().trim().min(1),
    url: webUrl,
    published: z.date(),
    keywords: z.array(z.string()).default([]),
    feedDescription: z.string().optional(),
    summary: z.string().transform(currentSummary).optional(),
    summaryEvidenceChecked: z.boolean().optional(),
});

export const createNewsSchema = newsSchema.omit({ id: true });
export type News = z.infer<typeof newsSchema>;

export const newsFactory = (dto: z.infer<typeof createNewsSchema>): News => ({
    ...dto,
    id: new Bun.SHA256().update(`${dto.url}-${dto.title}`).digest("hex"),
});

function records(news: News[]) {
    return Object.fromEntries(news.map((item) => [item.id, JSON.stringify(item)]));
}

// Build the replacement off-key. A failed write cannot delete the published feed.
const replaceHash = `
redis.call('HSET', KEYS[2], unpack(ARGV))
redis.call('RENAME', KEYS[2], KEYS[1])
return 1
`;

export class KVRepository {
    constructor(
        private readonly kv: Redis,
        private readonly key: string,
    ) {}

    async find(): Promise<News[]> {
        const data = await this.kv.hgetall<Record<string, News | string>>(this.key);
        if (!data) return [];
        const news = Object.entries(data).flatMap(([id, raw]) => {
            try {
                const item = typeof raw === "string" ? JSON.parse(raw) : raw;
                const article = newsSchema.parse({ ...item, id, published: new Date(item.published) });
                // Recheck old numeric claims once against the article before displaying them.
                if (!article.summaryEvidenceChecked && article.summary && /\d/.test(article.summary))
                    delete article.summary;
                return [article];
            } catch {
                log("cache.invalid_record");
                return [];
            }
        });
        return news.sort((a, b) => b.published.getTime() - a.published.getTime());
    }

    async saveNews(news: News[]) {
        if (news.length) await this.kv.hmset(this.key, records(news));
    }

    async replace(news: News[]) {
        if (!news.length) return;
        const staging = `${this.key}:pending:${crypto.randomUUID()}`;
        await this.kv.eval(replaceHash, [this.key, staging], Object.entries(records(news)).flat());
    }
}
