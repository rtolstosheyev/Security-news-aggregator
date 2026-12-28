import { expect, test } from "bun:test";
import { SummaryQueue } from "../src/workers/summaryMaker";

test("background generation skips cached articles and retries only failures once", async () => {
    const calls: string[] = [];
    const queue = new SummaryQueue(async ({ id }) => {
        calls.push(id);
        if (calls.length === 1) throw new Error("offline");
        return "Summary " + id;
    });
    queue.load(["a", "b", "c"].map(id => ({
        id, title: id, published: new Date(), url: "https://example.org/" + id,
        keywords: [], summary: id === "a" ? "Cached" : undefined,
    })));
    expect(queue.snapshot().b.status).toBe("queued");
    await queue.idle();
    expect(calls).toEqual(["b", "c"]);
    expect(queue.snapshot().a.summary).toBe("Cached");
    expect(queue.snapshot().b.status).toBe("failed");
    queue.retry(["unknown", "a", "b", "b", "c"]);
    await queue.idle();
    expect(calls).toEqual(["b", "c", "b"]);
    expect(queue.snapshot().b.summary).toBe("Summary b");
});
