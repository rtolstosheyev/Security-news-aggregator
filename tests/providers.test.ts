import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateEnvironment } from "../src/configs/schema";
import { KVRepository, newsFactory } from "../src/dao/db";
import { SQLiteStore } from "../src/dao/sqlite";
import { localRanking, modelProvider } from "../src/services/provider";
import { complete } from "../src/services/aiService";
import { initTemplate } from "../src/templates/aiTemplates";
import { z } from "zod";

const story = newsFactory({
    title: "Gateway security update",
    keywords: [],
    published: new Date(1000),
    url: "https://example.org/a",
});
const other = newsFactory({
    ...story,
    title: "Weekly roundup",
    published: new Date(2000),
    url: "https://example.org/b",
});
const summary = "• Source — The gateway vendor has released a security update for all affected products.";

test("credentials are optional, partial configurations fail closed and Redis is selected independently", () => {
    const empty = validateEnvironment({}, false);
    expect(empty.STORAGE_PROVIDER).toBe("sqlite");
    expect(modelProvider(empty)).toBeUndefined();
    const env = validateEnvironment(
        {
            AI_PROVIDER: "groq",
            AI_MODEL: "fixture",
            AI_API_KEY: "fixture",
            REDIS_URL: "redis://localhost:6379",
        },
        false,
    );
    expect(env.AI_PROVIDER).toBe("groq");
    expect(env.STORAGE_PROVIDER).toBe("redis");
    expect(() => validateEnvironment({ STORAGE_PROVIDER: "redis" }, false)).toThrow(/REDIS_URL/);
    for (const url of [
        "https://secret@host.test",
        "redis:///0",
        "redis://host.test/not-a-db",
        "redis://host.test/?token=secret",
    ]) {
        expect(() => validateEnvironment({ REDIS_URL: url }, false)).toThrow(
            /^Missing or invalid environment settings: REDIS_URL$/,
        );
    }
    expect(() => validateEnvironment({ AI_PROVIDER: "foundry" }, false)).toThrow(/AI_MODEL/);
    expect(() => validateEnvironment({ AI_PROVIDER: "groq" }, false)).toThrow(/AI_API_KEY/);
    expect(() => validateEnvironment({ AI_BASE_URL: "https://example.org" }, false)).toThrow(/AI_PROVIDER/);
    for (const url of [
        "https://secret@host.test",
        "http://host.test",
        "https://host.test/?token=secret",
        "bad",
    ]) {
        expect(() =>
            validateEnvironment(
                { AI_PROVIDER: "openai-compatible", AI_BASE_URL: url, AI_MODEL: "test" },
                false,
            ),
        ).toThrow(/^Missing or invalid environment settings: AI_BASE_URL$/);
    }
    for (const value of ['{"Authorization":"secret"}', '{"X-Token":"test\\nsecret"}', "bad"]) {
        expect(() => validateEnvironment({ AI_PROVIDER: "local", AI_HEADERS_JSON: value }, false)).toThrow(
            /^Missing or invalid environment settings: AI_HEADERS_JSON$/,
        );
    }
    expect(localRanking([other, story], "Gateway", "", 1)).toEqual([{ ...story, keywords: ["Gateway"] }]);
    expect(localRanking([other, story], "", "roundup", 1)).toEqual([story]);
});

for (const mode of ["foundry", "openai-compatible", "loopback"]) {
    test(`${mode} uses the configured endpoint and only its own credentials`, async () => {
        const base =
            mode === "foundry"
                ? "https://example.openai.azure.com/openai/v1"
                : mode === "loopback"
                  ? "http://localhost:11434/v1"
                  : "https://model.example.org/v1";
        const env = validateEnvironment(
            {
                AI_PROVIDER: mode === "loopback" ? "openai-compatible" : mode,
                AI_BASE_URL: `${base}/`,
                AI_MODEL: "deployment",
                ...(mode === "loopback" ? {} : { AI_API_KEY: "fixture" }),
                AI_HEADERS_JSON: '{"X-Team":"security"}',
            },
            false,
        );
        const calls: Request[] = [];
        const transport = Object.assign(
            async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
                calls.push(new Request(input, init));
                return Response.json({
                    id: "test",
                    model: "deployment",
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            finish_reason: "stop",
                            message: {
                                role: "assistant",
                                content: JSON.stringify({ answers: [{ id: 0, keywords: ["Gateway"] }] }),
                            },
                        },
                    ],
                });
            },
            { preconnect: fetch.preconnect },
        );
        const provider = modelProvider(env, transport);
        if (!provider) throw new Error("Missing provider");
        const rows = await complete([story], "Gateway", "", 1, provider("deployment"), initTemplate);
        expect(rows[0]?.keywords).toEqual(["Gateway"]);
        const [request] = calls;
        if (!request) throw new Error("Missing request");
        expect(request.url).toBe(`${base}/chat/completions`);
        expect(request.headers.get("authorization")).toBe(
            mode === "openai-compatible" ? "Bearer fixture" : null,
        );
        expect(request.headers.get("api-key")).toBe(mode === "foundry" ? "fixture" : null);
        expect(request.headers.get("x-team")).toBe("security");
        expect(request.redirect).toBe("error");
        const body = await request.json();
        if (mode === "foundry") {
            expect(body).toHaveProperty("max_completion_tokens", 900);
            expect(JSON.stringify(body)).not.toMatch(/"(minimum|maximum|minItems|maxLength|max_tokens)":/);
        }
        expect(body).toMatchObject({
            model: "deployment",
            response_format: { type: "json_schema" },
        });
    });
}

test("SQLite retains articles, worker state and validated summaries across restarts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "feed-test-"));
    const path = join(dir, "test.sqlite");
    let store = new SQLiteStore(path);
    try {
        const repo = new KVRepository(store, "feed", "local");
        const first = await repo.replace([story], null, "test");
        await repo.saveSummary(story, summary, first);
        const second = await repo.replace([other], first, "test");
        await expect(repo.saveSummary(story, summary, first)).rejects.toThrow("Stale");
        await expect(repo.replace([story], first, "test")).rejects.toThrow("replaced");
        const deadline = Date.now() + 60000;
        await repo.workers.defer(deadline);
        await repo.workers.defer(deadline - 1000);
        await repo.workers.ranking("x", z.number(), async () => 1);
        await repo.workers.failed(other.id, {
            reason: "provider",
            nextAt: deadline,
            attempts: 1,
            version: "test",
        });
        store.close();
        store = new SQLiteStore(path);
        const next = new KVRepository(store, "feed", "local");
        expect(await next.workers.cooldown()).toBe(deadline);
        expect(await next.workers.ranking("x", z.number(), async () => 2)).toBe(1);
        expect((await next.workers.retries([other.id])).size).toBe(1);
        await next.saveSummary(other, summary, second);
        expect((await next.workers.retries([other.id])).size).toBe(0);
        const third = await next.replace([story], second, "test");
        expect((await next.find())[0]?.summary).toBe(summary);
        const different = new KVRepository(store, "feed", "foundry");
        expect((await different.find())[0]?.summary).toBeUndefined();
        expect(await different.workers.cooldown()).toBe(0);
        await next.replace([{ ...story, feedDescription: "changed" }], third, "test");
        expect((await next.find())[0]?.summary).toBeUndefined();
    } finally {
        store.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test("the app can rank, summarize and reload a briefing without credentials or network calls", async () => {
    const child = Bun.spawn(
        [
            process.execPath,
            "--no-env-file",
            "-e",
            `
        import {rank,repository,summarize} from "./src/services/newsService";
        import {newsFactory} from "./src/dao/db";
        import {ENV} from "./src/configs/configProvider";
        if(ENV.AI_PROVIDER!=="local"||ENV.STORAGE_PROVIDER!=="sqlite")throw Error("unexpected provider");
        const item=newsFactory({title:"Gateway security update",published:new Date(),keywords:[],url:"https://example.org/a",feedDescription:"The gateway vendor has released a security update for all affected products."});
        const ranked=await rank([item],"Gateway","",1);
        const meta=await repository.replace(ranked,null,"fixture");
        await summarize(item,meta);
        const [saved]=await repository.find();
        if(saved?.keywords[0]!=="Gateway"||!saved?.summary?.startsWith("• Source —"))throw Error("no local result");
    `,
        ],
        { env: { SQLITE_PATH: ":memory:" }, stdout: "pipe", stderr: "pipe" },
    );
    const errors = await new Response(child.stderr).text();
    expect(errors).toBe("");
    expect(await child.exited).toBe(0);
});
