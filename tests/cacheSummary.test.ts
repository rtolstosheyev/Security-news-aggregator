import { test, expect } from "bun:test";
import type { Redis } from "@upstash/redis";
import { newsFactory, KVRepository } from "../src/dao/db";
import { SummaryQueue } from "../src/workers/summaryMaker";

test("cached placeholders disappear, unverified counts regenerate once and checked summaries survive reload", async () => {
    const numeric = "• Issue — Scanned 416,000 sites.";
    const clean = "• Issue — Example service failed";
    const bad = "• Issue — cyber_fraud_scams_money_laundering\n• Action — identify";
    const items = [numeric, bad, `${clean}\n• Action — finish`, clean].map((summary, i) =>
        newsFactory({
            title: `Story ${i}`,
            url: `https://example.org/${i}`,
            published: new Date(0),
            keywords: [],
            summary,
        }),
    );
    const db: Record<string, string> = {};
    const repo = new KVRepository(
        {
            hgetall: async () => db,
            hmset: async (_: string, records: Record<string, string>) => Object.assign(db, records),
        } as unknown as Redis,
        "fixture",
    );
    await repo.saveNews(items);
    const before = await repo.find();
    expect(before.map((n) => n.summary)).toEqual([undefined, undefined, clean, clean]);
    const calls: string[] = [];
    const queue = new SummaryQueue(async (n) => {
        calls.push(n.title);
        const summary = "• Issue — Scanners targeted 351,000 sites.";
        await repo.saveNews([{ ...n, summary, summaryEvidenceChecked: true }]);
        return summary;
    });
    queue.load(before);
    await queue.idle();
    queue.load(await repo.find());
    await queue.idle();
    expect(calls).toEqual(["Story 0", "Story 1"]);
    expect(Object.values(queue.snapshot()).every((state) => state.status === "ready")).toBe(true);
});
