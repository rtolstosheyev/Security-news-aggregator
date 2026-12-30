import { recoverSummary, SummaryError } from "../src/services/summaryError";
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
    expect(queue.snapshot().b).toEqual({ status: "failed", reason: "unknown" });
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

test("recovery limits retries and never switches models to bypass a cooldown", async () => {
    const calls: string[] = [];
    const fallback = await recoverSummary("main", "backup", async (model) => {
        calls.push(model);
        return model === "backup" ? "Verified summary" : undefined;
    });
    expect(fallback).toBe("Verified summary");
    expect(calls).toEqual(["main", "backup"]);
    let attempts = 0;
    const provider = async () => {
        if (++attempts === 1) throw { statusCode: 503 };
        return "Recovered";
    };
    expect(await recoverSummary("main", undefined, provider, async () => {})).toBe("Recovered");
    expect(attempts).toBe(2);
    await expect(
        recoverSummary("main", "backup", async (model) => {
            calls.push(model);
            throw { statusCode: 429 };
        }),
    ).rejects.toThrow("quota");
    expect(calls).toEqual(["main", "backup", "main"]);
});
test("failed snapshots expose only a safe reason and clear it after retry", async () => {
    let failed = true;
    const queue = new SummaryQueue(async () => {
        if (failed) throw new SummaryError("source");
        return "Recovered";
    });
    queue.load([{ id: "a", title: "A", published: new Date(), keywords: [], url: "https://example.org" }]);
    await queue.idle();
    expect(queue.snapshot().a).toEqual({ status: "failed", reason: "source" });
    failed = false;
    queue.retry(["a"]);
    await queue.idle();
    expect(queue.snapshot().a).toEqual({ status: "ready", summary: "Recovered" });
});
