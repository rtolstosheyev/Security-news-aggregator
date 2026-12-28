import { expect, test } from "bun:test";
import { createHandler } from "../src/http";
import { SummaryQueue } from "../src/workers/summaryMaker";
import { newsFactory } from "../src/dao/db";

const article = newsFactory({
    title: "<Example>",
    keywords: [],
    url: "https://example.org",
    published: new Date(),
});
async function fixture(read = async () => [article]) {
    let ranks = 0;
    const state = { refreshing: false, lastPublishedAt: null, outcome: "cached" };
    const handler = await createHandler({
        read,
        state,
        summaries: new SummaryQueue(async () => undefined),
        rank: async (items) => {
            ranks++;
            return items.map((item) => item.id);
        },
    });
    const request = (path: string, method = "GET", body?: string) =>
        handler(new Request(`http://localhost${path}`, { method, body }));
    return { request, state, ranks: () => ranks };
}

test("liveness stays independent of Redis and readiness requires a feed", async () => {
    for (const read of [
        async () => [],
        async () => {
            throw new Error("sensitive provider message");
        },
    ]) {
        const { request } = await fixture(read);
        expect((await request("/health")).status).toBe(200);
        expect((await request("/health/live")).status).toBe(200);
        const result = await request("/health/ready");
        expect(result.status).toBe(503);
        expect(await result.text()).not.toContain("sensitive");
    }
    const { request } = await fixture();
    expect((await request("/health/ready")).status).toBe(200);
    expect(await (await request("/metrics")).text()).not.toContain(article.id);
});
test("HTML escapes titles, sets response headers and only serves public assets", async () => {
    const { request } = await fixture();
    const result = await request("/");
    expect(await result.text()).toContain("&lt;Example&gt;");
    expect(result.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect((await request("/components/News.tsx")).status).toBe(404);
    expect((await request("/script.js")).status).toBe(200);
});
test("concurrent Top 5 calls share a ranking and repeated requests are bounded", async () => {
    const { request, ranks } = await fixture();
    await Promise.all(Array.from({ length: 30 }, () => request("/api/top", "POST")));
    expect(ranks()).toBe(1);
    const limited = await request("/api/top", "POST");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
});
test("retry validates IDs, respects refresh and has an independent limit", async () => {
    const { request, state } = await fixture();
    const retry = (body = JSON.stringify([article.id])) => request("/api/summaries", "POST", body);
    expect((await retry('["bad"]')).status).toBe(400);
    state.refreshing = true;
    expect((await retry()).status).toBe(409);
    state.refreshing = false;
    for (let i = 0; i < 5; i++) expect((await retry()).status).toBe(200);
    expect((await retry()).status).toBe(429);
    expect((await request("/api/summaries")).status).toBe(200);
});

test("the API contract publishes the same retry limits as the handler", async () => {
    const { request } = await fixture();
    const response = await request("/openapi.json");
    const api = await response.json();
    const schema = api.paths["/api/summaries"].post.requestBody.content["application/json"].schema;
    expect(schema.maxItems).toBe(100);
    expect(schema.minItems).toBe(1);
    expect(Object.keys(api.paths)).toContain("/health/ready");
});
