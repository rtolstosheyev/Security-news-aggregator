import { test, expect } from "bun:test";

import { SQLiteStore } from "../src/dao/sqlite";
import { newsFactory, KVRepository } from "../src/dao/db";
import { SummaryQueue } from "../src/workers/summaryMaker";

test("missing and placeholder summaries regenerate once while validated summaries skip repeated work", async () => {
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
    const store = new SQLiteStore(":memory:");
    const repo = new KVRepository(store, "feed");
    const meta = await repo.replace(items, null, "fixture");
    for (const item of items.slice(1)) await repo.saveSummary(item, item.summary ?? "", meta);
    const before = await repo.find();
    store.close();
    expect(before.map((n) => n.summary)).toEqual([undefined, undefined, clean, clean]);
    const calls: string[] = [];
    const queue = new SummaryQueue(async (n) => {
        calls.push(n.title);
        const summary = "• Issue — Scanners targeted 351,000 sites.";
        n.summary = summary;
        return summary;
    });
    queue.load(before);
    await queue.idle();
    queue.load(before);
    await queue.idle();
    expect(calls).toEqual(["Story 0", "Story 1"]);
    expect(Object.values(queue.snapshot()).every((state) => state.status === "ready")).toBe(true);
});
