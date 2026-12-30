import { canonicalUrl, digest, publication, type Publication, WorkerStore } from "./persistence";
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
    id: digest(canonicalUrl(dto.url)),
});

// Refresh normalized URLs without rewriting publisher links.
export function summaryVersion(item: News) {
    return digest(["evidence-v2", item.id, item.feedDescription ?? "", item.published.toISOString()]);
}
const storedSummary = z.object({ version: z.string(), text: z.string().transform(currentSummary) });

// Keep the configured root hash (news-prd or news-test). KEYS contains the root,
// a temporary rollback copy, then live and retiring article/summary pairs.
const publish = `
local revision=redis.call('HGET',KEYS[1],'revision') or ''
if revision==ARGV[2] then return 1 end
if revision~=ARGV[1] then return 0 end
local count=tonumber(ARGV[4])
for i=1,count do
 redis.call('SET',KEYS[2*i+1],ARGV[3+2*i])
 local summary=ARGV[4+2*i]
 if summary~='' then redis.call('SET',KEYS[2*i+2],summary)
 else redis.call('PERSIST',KEYS[2*i+2]) end
end
if revision=='' and redis.call('EXISTS',KEYS[1])==1 then
 redis.call('RENAME',KEYS[1],KEYS[2])
 redis.call('EXPIRE',KEYS[2],2592000)
end
redis.call('HSET',KEYS[1],'revision',ARGV[2],'feed',ARGV[3])
for i=2*count+3,#KEYS do redis.call('EXPIRE',KEYS[i],2592000) end
return 1`;

const save = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2])
redis.call('DEL',KEYS[3])
return 1`;

// Guard the gap between fetching the index and reading its members.
const readMembers = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
return redis.call('MGET',unpack(KEYS,2))`;

function parseArticle(raw: unknown, id: string) {
    try {
        const item = typeof raw === "string" ? JSON.parse(raw) : raw;
        return newsSchema.parse({ ...item, id, published: new Date(item.published) });
    } catch {
        log("cache.invalid_record");
        return undefined;
    }
}
export function legacyArticles(data: Record<string, unknown>) {
    const items = new Map<string, News>();
    for (const [id, raw] of Object.entries(data)) {
        const old = parseArticle(raw, id);
        if (!old) continue;
        if (!old.summaryEvidenceChecked && old.summary && /\d/.test(old.summary)) delete old.summary;
        const item = newsFactory(old);
        const prior = items.get(item.id);
        if (
            !prior ||
            item.published > prior.published ||
            (+item.published === +prior.published && !prior.summary && item.summary)
        )
            items.set(item.id, item);
    }
    return [...items.values()].sort((a, b) => +b.published - +a.published).slice(0, 100);
}

export class KVRepository {
    readonly workers: WorkerStore;
    private readonly prefix: string;
    private memo?: { expires: number; data: Promise<News[]> } | undefined;
    constructor(
        private kv: Redis,
        private key: string,
    ) {
        this.prefix = `${key}:v2`;
        this.workers = new WorkerStore(kv, this.prefix);
    }
    private keys(id: string) {
        return [`${this.prefix}:article:${id}`, `${this.prefix}:summary:${id}`];
    }
    async snapshot(retry = true): Promise<{ meta: Publication | null; news: News[] }> {
        let root = await this.kv.hgetall<Record<string, unknown>>(this.key);
        if (this.key === "news-prd" && (!root || !Object.keys(root).length)) {
            // Production only. The legacy hash stays available for rollback.
            root = await this.kv.hgetall<Record<string, unknown>>("news");
        }
        if (!root?.revision) return { meta: null, news: legacyArticles(root ?? {}) };
        const meta = publication.parse(root.feed);
        const values = await this.kv.eval<string[], unknown[] | number>(
            readMembers,
            [this.key, ...meta.ids.flatMap((id) => this.keys(id))],
            [meta.revision],
        );
        if (!Array.isArray(values)) {
            if (retry) return this.snapshot(false);
            throw new Error("Feed changed while reading");
        }
        const news: News[] = [];
        meta.ids.forEach((id, i) => {
            const item = parseArticle(values[2 * i], id);
            if (!item) return;
            delete item.summary;
            const value = values[2 * i + 1];
            let parsed = value;
            if (typeof value === "string") {
                try {
                    parsed = JSON.parse(value);
                } catch {
                    log("cache.invalid_summary");
                }
            }
            const summary = storedSummary.safeParse(parsed);
            if (summary.success && summary.data.version === summaryVersion(item) && summary.data.text) {
                item.summary = summary.data.text;
                item.summaryEvidenceChecked = true;
            }
            news.push(item);
        });
        return { meta, news: news.sort((a, b) => +b.published - +a.published) };
    }
    find(bypass = false) {
        if (!bypass && this.memo && Date.now() < this.memo.expires) return this.memo.data;
        const data = this.snapshot().then((s) => s.news);
        if (!bypass) {
            this.memo = { expires: Date.now() + 5000, data };
            data.catch(() => {
                if (this.memo?.data === data) this.memo = undefined;
            });
        }
        return data;
    }
    async replace(news: News[], previous: Publication | null, fingerprint: string, publishedAt = Date.now()) {
        if (!news.length) throw new Error("Cannot publish an empty feed");
        const ids = news.map((n) => n.id);
        const meta = publication.parse({ ids, revision: crypto.randomUUID(), fingerprint, publishedAt });
        const removed = previous?.ids.filter((id) => !ids.includes(id)) ?? [];
        const pairs = news.flatMap((item) => {
            const { summary, summaryEvidenceChecked, ...article } = item;
            // Only import inline summaries from the legacy hash. Normal refreshes
            // reuse the separate, version-checked record without overwriting it.
            return [
                JSON.stringify(article),
                !previous && summary ? JSON.stringify({ version: summaryVersion(item), text: summary }) : "",
            ];
        });
        const result = await this.kv.eval(
            publish,
            [this.key, `${this.prefix}:legacy`, ...[...ids, ...removed].flatMap((id) => this.keys(id))],
            [previous?.revision ?? "", meta.revision, JSON.stringify(meta), ids.length, ...pairs],
        );
        if (result !== 1) throw new Error("Feed was replaced by another worker");
        this.memo = undefined;
        return meta;
    }
    async saveSummary(item: News, summary: string, meta: Publication) {
        if (!meta.ids.includes(item.id)) throw new Error("Article no longer in feed");
        const value = JSON.stringify({ version: summaryVersion(item), text: summary });
        const result = await this.kv.eval(
            save,
            [this.key, `${this.prefix}:summary:${item.id}`, `${this.prefix}:retry:${item.id}`],
            [meta.revision, value],
        );
        if (result !== 1) throw new Error("Stale summary writer");
        this.memo = undefined;
    }
}
