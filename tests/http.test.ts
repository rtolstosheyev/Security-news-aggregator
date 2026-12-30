import { z } from "zod";
import { expect, test } from "bun:test";
import {
    liveSchema,
    readySchema,
    offlineSchema,
    metricsSchema,
    summaryStatus,
    topIdsSchema,
} from "../src/api";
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
    const summaries = new SummaryQueue(async () => undefined);
    summaries.load([{ ...article, summary: "Cached" }]);
    const handler = await createHandler({
        read,
        state,
        summaries,
        rank: async (items) => {
            ranks++;
            return items.map((item) => item.id);
        },
    });
    const request = (path: string, method = "GET", body?: string) =>
        handler(new Request(`http://localhost${path}`, { method, body: body ?? null }));
    return { request, state, handler, ranks: () => ranks };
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
        offlineSchema.parse(await result.json());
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
    const limited = await retry();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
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

test("real handler responses match the published schemas", async () => {
    const { request, handler } = await fixture();
    const api = await (await request("/openapi.json")).json();
    for (const [path, method, schema] of [
        ["/health/live", "get", liveSchema],
        ["/health", "get", liveSchema],
        ["/health/ready", "get", readySchema],
        ["/metrics", "get", metricsSchema],
        ["/api/top", "post", topIdsSchema],
        ["/api/summaries", "get", summaryStatus],
        ["/api/summaries", "post", summaryStatus],
    ] as const) {
        const response = await request(
            path,
            method.toUpperCase(),
            path === "/api/summaries" && method === "post" ? JSON.stringify([article.id]) : undefined,
        );
        expect(response.status).toBe(200);
        schema.parse(await response.json());
        expect(api.paths[path][method].responses[200].content["application/json"].schema).toEqual(
            JSON.parse(JSON.stringify(z.toJSONSchema(schema))),
        );
    }
    for (const path of ["/api/top", "/api/summaries"]) {
        const res = await handler(
            new Request(`http://localhost${path}`, {
                method: "POST",
                headers: { "sec-fetch-site": "cross-site" },
            }),
        );
        expect(res.status).toBe(403);
        expect(api.paths[path].post.responses[403]).toBeDefined();
        expect(api.paths[path].post.responses[429].headers["Retry-After"]).toBeDefined();
    }
    expect(api.paths["/api/summaries"].post.responses[409]).toBeDefined();
});

test("the feed links to a blue shield SVG and a multi-size favicon fallback", async () => {
    const { request } = await fixture();
    const html = await (await request("/")).text();
    for (const [path, type] of [
        ["/favicon.svg", "image/svg+xml"],
        ["/favicon.ico", "image/x-icon"],
    ] as const) {
        expect(html).toContain(`rel="icon" href="${path}"`);
        const response = await request(path);
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toContain(type);
        if (path === "/favicon.svg") {
            expect(await response.text()).toContain("<svg");
        } else {
            const bytes = new Uint8Array(await response.arrayBuffer());
            expect([...bytes.slice(0, 6)]).toEqual([0, 0, 1, 0, 3, 0]);
            expect([bytes[6], bytes[22], bytes[38]]).toEqual([16, 32, 48]);
        }
    }
});
