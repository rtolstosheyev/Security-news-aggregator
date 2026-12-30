import { RedisStore } from "../src/dao/redis";
import { expect, test } from "bun:test";
import { newsFactory, summaryVersion, KVRepository } from "../src/dao/db";
import { canonicalUrl, fresh } from "../src/dao/persistence";
import { SummaryQueue } from "../src/workers/summaryMaker";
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
});

test("restarts honor the original deadline, date window and preference changes", () => {
    const meta = { revision: crypto.randomUUID(), ids: [story.id], fingerprint: "a", publishedAt: 1000 };
    expect(fresh(meta, "a", 60000, 60999)).toBe(true);
    expect(fresh(meta, "a", 60000, 61000)).toBe(false);
    expect(fresh(meta, "b", 60000, 1001)).toBe(false);
    expect(fresh(null, "a", 60000, 1001)).toBe(false);
    expect(fresh(meta, "a", 60000, 999)).toBe(false);
});

// Only use a temporary loopback database, never app credentials.
const port = Number(process.env.TEST_REDIS_PORT);
test.skipIf(!port)("Redis publication, retention, isolation and restart recovery", async () => {
    const url = `redis://127.0.0.1:${port}/1`;
    const client = new Bun.RedisClient(url);
    const secondClient = new Bun.RedisClient(url);
    const key = `fixture:${crypto.randomUUID()}`;
    try {
        const first = new KVRepository(new RedisStore(client), key);
        expect(await first.find()).toEqual([]);
        const summary = "• Issue — Saved summary";
        const one = await first.replace([story], null, "first");
        await first.saveSummary(story, summary, one);
        expect((await first.find())[0]?.summary).toBe(summary);
        expect(first.find()).toBe(first.find());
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
        const next = new KVRepository(new RedisStore(secondClient), key);
        expect((await next.find()).find((n) => n.id === story.id)?.summary).toBe(summary);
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
        const isolated = new KVRepository(new RedisStore(secondClient), `${key}-test`);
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
        secondClient.close();
        client.close();
    }
});
