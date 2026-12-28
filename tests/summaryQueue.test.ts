import { expect, test } from "bun:test";
import { SummaryQueue } from "../src/workers/summaryMaker";

test("background generation skips cached articles and retries only failures once", async () => {
    const calls: string[] = [];
    const queue = new SummaryQueue(async ({ id }) => {
        calls.push(id);
        if (calls.length === 1) throw new Error("offline");
        return `Summary ${id}`;
    });
    queue.load(
        ["a", "b", "c"].map((id) => ({
            id,
            title: id,
            published: new Date(),
            url: `https://example.org/${id}`,
            keywords: [],
            summary: id === "a" ? "Cached" : undefined,
        })),
    );
    expect(queue.snapshot().b?.status).toBe("queued");
    await queue.idle();
    expect(calls).toEqual(["b", "c"]);
    expect(queue.snapshot().a?.summary).toBe("Cached");
    expect(queue.snapshot().b?.status).toBe("failed");
    queue.retry(["unknown", "a", "b", "b", "c"]);
    await queue.idle();
    expect(calls).toEqual(["b", "c", "b"]);
    expect(queue.snapshot().b?.summary).toBe("Summary b");
});

test("a long provider cooldown blocks both retries and new calls", async () => {
    const { ProviderQuota } = await import("../src/services/quota");
    const guard = new ProviderQuota();
    let calls = 0;
    const call = async () => {
        calls++;
        throw Object.assign(new Error("quota"), {
            statusCode: 429,
            responseHeaders: { "retry-after": "900" },
        });
    };
    await expect(guard.run(call, true)).rejects.toThrow("quota");
    await expect(guard.run(call)).rejects.toThrow("cooldown");
    expect(calls).toBe(1);
    expect(guard.remaining()).toBeGreaterThan(890);
    expect(guard.remaining(Date.now() + 902000)).toBe(0);
});
