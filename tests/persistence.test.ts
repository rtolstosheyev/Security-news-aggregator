import { UpstashStore } from "../src/dao/upstash";
import { expect, test } from "bun:test";
import { newsFactory, legacyArticles, summaryVersion, KVRepository } from "../src/dao/db";
import { canonicalUrl, fresh } from "../src/dao/persistence";
import { SummaryQueue } from "../src/workers/summaryMaker";
import { Redis } from "@upstash/redis";
import { z } from "zod";

const story = newsFactory({
    title: "Original",
    published: new Date(1000),
    keywords: [],
    url: "https://example.org/news?id=1",
});
test("tracking parameters and title corrections preserve IDs but distinct query IDs do not", () => {
    const updated = newsFactory({
        ...story,
        title: "Corrected",
        url: "https://EXAMPLE.org/news?id=1&utm_source=test&fbclid=1#top",
    });
    expect(updated.id).toBe(story.id);
    expect(canonicalUrl(updated.url)).toBe(story.url);
    expect(newsFactory({ ...story, url: "https://example.org/news?id=2" }).id).not.toBe(story.id);
    expect(summaryVersion({ ...story, feedDescription: "New evidence" })).not.toBe(summaryVersion(story));
    const migrated = legacyArticles({
        ["a".repeat(64)]: story,
        ["b".repeat(64)]: { ...updated, summary: "A saved summary" },
    });
    expect(migrated).toHaveLength(1);
    expect(migrated[0]?.summary).toBe("• A saved summary");
});

test("restarts honor the original deadline, date window and preference changes", () => {
    const meta = { revision: crypto.randomUUID(), ids: [story.id], fingerprint: "a", publishedAt: 1000 };
    expect(fresh(meta, "a", 60000, 60999)).toBe(true);
    expect(fresh(meta, "a", 60000, 61000)).toBe(false);
    expect(fresh(meta, "b", 60000, 1001)).toBe(false);
    expect(fresh(null, "a", 60000, 1001)).toBe(false);
    expect(fresh(meta, "a", 60000, 999)).toBe(false);
});

// Exercise the real Upstash command encoder and response parser against a disposable
// Redis. Keep the adapter local to the test process and never use app credentials.
const port = Number(process.env.TEST_REDIS_PORT);
test.skipIf(!port)("Redis migration, atomic publication, retention and restart recovery", async () => {
    const client = new Bun.RedisClient(`redis://127.0.0.1:${port}`);
    const key = `fixture:${crypto.randomUUID()}`;
    let reads = 0;
    const kv = new Redis({
        async request<T>({ body }: { body?: unknown }) {
            const [cmd, ...args] = body as [string, ...unknown[]];
            reads++;
            const value = await client.send(cmd, args.map(String));
            if (cmd.toLowerCase() === "hgetall" && !Array.isArray(value))
                return { result: Object.entries(value ?? {}).flat() as T };
            return { result: value as T };
        },
    });
    try {
        const first = new KVRepository(new UpstashStore(kv), key);
        const legacy = { ...story, id: "f".repeat(64), summary: "• Issue — Saved summary" };
        await client.send("HSET", [key, legacy.id, JSON.stringify(legacy)]);
        const old = await first.snapshot();
        expect(old.news[0]?.id).toBe(story.id);
        const one = await first.replace(old.news, null, "first");
        expect((await first.find())[0]?.summary).toBe(legacy.summary);
        const count = reads;
        await Promise.all([first.find(), first.find()]);
        expect(reads).toBe(count);
        const other = newsFactory({ ...story, url: "https://example.org/other" });
        const two = await first.replace([other], one, "second");
        const saved = `${key}:v2:summary:${story.id}`;
        expect(await client.ttl(saved)).toBeGreaterThan(2591900);
        expect(await client.ttl(`${key}:v2:article:${other.id}`)).toBe(-1);
        await expect(first.saveSummary(story, "Stale result", one)).rejects.toThrow("Stale");
        await expect(first.replace([story], one, "stale")).rejects.toThrow("replaced");
        expect((await first.find())[0]?.id).toBe(other.id);
        const three = await first.replace([story, other], two, "third");
        expect(await client.ttl(saved)).toBe(-1);
        const next = new KVRepository(new UpstashStore(kv), key);
        expect((await next.find()).find((n) => n.id === story.id)?.summary).toBe(legacy.summary);
        const queue = new SummaryQueue(async () => undefined, next.workers);
        queue.load([other], three);
        await queue.idle();
        const retries = await first.workers.retries([other.id]);
        expect(retries.get(other.id)?.attempts).toBe(1);
        let calls = 0;
        const restarted = new SummaryQueue(async (n) => {
            calls++;
            await next.saveSummary(n, "• Issue — Fixed summary", three);
            return "• Issue — Fixed summary";
        }, next.workers);
        restarted.load([other], three, retries);
        await restarted.idle();
        expect(calls).toBe(0);
        restarted.retryDue(Date.now() + 301000);
        await restarted.idle();
        expect(calls).toBe(1);
        expect((await next.workers.retries([other.id])).size).toBe(0);
        expect((await next.find()).find((n) => n.id === other.id)?.summary).toBe("• Issue — Fixed summary");
        await next.replace([{ ...story, feedDescription: "Updated" }], three, "fourth");
        expect((await next.find())[0]?.summary).toBeUndefined();
        expect(await client.hlen(key)).toBe(2);
        expect(await client.ttl(`${key}:v2:legacy`)).toBeGreaterThan(2591900);
        expect(await client.hget(`${key}:v2:legacy`, legacy.id)).toBe(JSON.stringify(legacy));
        const isolated = new KVRepository(new UpstashStore(kv), `${key}-test`);
        expect(await isolated.find()).toEqual([]);
        await isolated.replace([other], null, "test");
        expect((await first.find(true))[0]?.id).toBe(story.id);
        const deadline = Date.now() + 10000;
        await first.workers.defer(deadline);
        await next.workers.defer(deadline - 1000);
        expect(await next.workers.cooldown()).toBe(deadline);
        const rank = async () => [story.id];
        await first.workers.ranking("topics", z.array(z.string()), rank);
        expect(
            await next.workers.ranking("topics", z.array(z.string()), async () => {
                throw Error("cache miss");
            }),
        ).toEqual([story.id]);
    } finally {
        client.close();
    }
});

test("only an empty production root imports the original news hash", async () => {
    const reads: string[] = [];
    const kv = new Redis({
        async request<T>({ body }: { body?: unknown }) {
            const [cmd, key] = body as [string, string];
            expect(cmd.toLowerCase()).toBe("hgetall");
            reads.push(key);
            return { result: (key === "news" ? [story.id, JSON.stringify(story)] : []) as T };
        },
    });
    expect(await new KVRepository(new UpstashStore(kv), "news-test").find()).toEqual([]);
    expect(await new KVRepository(new UpstashStore(kv), "news-prd").find()).toEqual([story]);
    expect(reads).toEqual(["news-test", "news-prd", "news"]);
});
