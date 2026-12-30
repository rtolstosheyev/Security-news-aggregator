import { expect, test } from "bun:test";
import { generateText } from "ai";
import { validateEnvironment, type Environment } from "../src/configs/schema";
import { modelProvider } from "../src/services/provider";
import { rankingOptions } from "../src/services/aiService";
import { summaryRequest } from "../src/services/summaryFormat";
import { initTemplate } from "../src/templates/aiTemplates";
import { examples, stories, checkSummary } from "./quality";

type Provider = Environment["AI_PROVIDER"];

// Wire fixtures go through each real SDK's request builder and response decoder.
function response(provider: Provider, text: string, body: string) {
    const part = { type: "text", text };
    const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
    switch (provider) {
        case "openai":
        case "xai":
            return {
                id: "resp_fixture",
                object: "response",
                status: "completed",
                created_at: 123,
                model: "fixture",
                usage,
                output: [
                    {
                        id: "msg_fixture",
                        type: "message",
                        role: "assistant",
                        status: "completed",
                        content: [{ type: "output_text", text, annotations: [] }],
                    },
                ],
            };
        case "google":
        case "vertex":
            return {
                candidates: [
                    { index: 0, finishReason: "STOP", content: { role: "model", parts: [{ text }] } },
                ],
            };
        case "anthropic": {
            const tool = body.includes('"name":"json"');
            return {
                id: "msg_fixture",
                type: "message",
                role: "assistant",
                model: "fixture",
                usage,
                stop_reason: tool ? "tool_use" : "end_turn",
                content: [
                    tool
                        ? { type: "tool_use", id: "tool_fixture", name: "json", input: JSON.parse(text) }
                        : part,
                ],
            };
        }
        case "cohere":
            return {
                id: "fixture",
                finish_reason: "COMPLETE",
                message: { role: "assistant", content: [part] },
                usage: { tokens: usage, billed_units: usage },
            };
        case "bedrock": {
            const tool = body.includes('"name":"json"');
            return {
                output: {
                    message: {
                        role: "assistant",
                        content: [
                            tool
                                ? { toolUse: { name: "json", toolUseId: "fixture", input: JSON.parse(text) } }
                                : { text },
                        ],
                    },
                },
                stopReason: tool ? "tool_use" : "end_turn",
                usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
            };
        }
        case "gateway":
            return {
                content: [part],
                finishReason: { unified: "stop" },
                usage: { inputTokens: { total: 10 }, outputTokens: { total: 5 } },
                warnings: [],
            };
        default:
            return {
                id: "fixture",
                model: "fixture",
                object: "chat.completion",
                created: 123,
                choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            };
    }
}

const providers: Provider[] = [
    "openai",
    "anthropic",
    "google",
    "vertex",
    "bedrock",
    "cohere",
    "groq",
    "xai",
    "mistral",
    "deepseek",
    "gateway",
    "openai-compatible",
    "foundry",
];
for (const provider of providers) {
    test(`${provider} handles ranking and cited summaries through its SDK`, async () => {
        const env = validateEnvironment(
            {
                AI_PROVIDER: provider,
                AI_MODEL: "fixture",
                AI_API_KEY: "fixture-key",
                AWS_REGION: "us-east-1",
                ...(provider === "foundry" || provider === "openai-compatible"
                    ? { AI_BASE_URL: "https://fixture.example.org/openai/v1" }
                    : {}),
            },
            false,
        );
        const example = examples[0];
        if (!example) throw Error("Missing example");
        const ranking = { answers: [{ id: 0, keywords: ["Patch"] }] };
        const outputs = [ranking, { ...example.expected, evidence: { issue: 1, impact: 0, action: 2 } }];
        const requests: Request[] = [];
        const transport = Object.assign(
            async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
                const request = new Request(input, init);
                requests.push(request);
                const body = await request.text();
                if (env.AI_OUTPUT_MODE === "text") expect(body).toContain("Return only a JSON object");
                return Response.json(response(provider, JSON.stringify(outputs.shift()), body));
            },
            { preconnect: fetch.preconnect },
        );
        const create = modelProvider(env, transport);
        if (!create) throw Error("No adapter");
        const model = create(provider === "gateway" ? "openai/fixture" : "fixture");
        const settings = { model, maxRetries: 0 };
        const ranked = await generateText({
            ...settings,
            ...rankingOptions(stories, "Security", "Marketing", 1, initTemplate),
        });
        expect(ranked.output).toEqual(ranking);
        const { options, resolve } = summaryRequest(example.article);
        const result = await generateText({ ...settings, ...options });
        expect(checkSummary(example, resolve(result.output))).toContain(example.expected.issue);
        expect(requests).toHaveLength(2);
        expect(requests.every((r) => r.redirect === "error")).toBe(true);
    });
}

test("text mode strips JSON fences and still rejects out-of-range article IDs", async () => {
    const env = validateEnvironment(
        {
            AI_PROVIDER: "openai-compatible",
            AI_BASE_URL: "http://localhost:11434/v1",
            AI_MODEL: "fixture",
            AI_OUTPUT_MODE: "text",
        },
        false,
    );
    const ids = [0, stories.length];
    const transport = Object.assign(
        async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
            const body = String(init?.body);
            expect(body).toContain("Return only a JSON object");
            expect(JSON.parse(body)).not.toHaveProperty("response_format");
            const json = JSON.stringify({ answers: [{ id: ids.shift(), keywords: [] }] });
            return Response.json(response("openai-compatible", ["```json", json, "```"].join("\n"), body));
        },
        { preconnect: fetch.preconnect },
    );
    const create = modelProvider(env, transport);
    if (!create) throw Error("No adapter");
    const options = {
        model: create("fixture"),
        maxRetries: 0,
        ...rankingOptions(stories, "Security", "", 1, initTemplate),
    };
    expect((await generateText(options)).output.answers[0]?.id).toBe(0);
    await expect(generateText(options)).rejects.toThrow();
    expect(ids).toHaveLength(0);
});

test("incomplete settings cannot use a different service's credentials", () => {
    for (const provider of [
        "groq",
        "openai",
        "anthropic",
        "google",
        "gateway",
        "xai",
        "mistral",
        "deepseek",
        "cohere",
    ]) {
        expect(() =>
            validateEnvironment(
                { AI_PROVIDER: provider, AI_MODEL: "demo", AWS_SECRET_ACCESS_KEY: "secret" },
                false,
            ),
        ).toThrow(/^Missing or invalid environment settings: AI_API_KEY$/);
    }
    expect(() => validateEnvironment({ AI_PROVIDER: "vertex", AI_MODEL: "demo" }, false)).toThrow(
        /GOOGLE_VERTEX_PROJECT/,
    );
    expect(() =>
        validateEnvironment({ AI_PROVIDER: "bedrock", AI_MODEL: "demo", AI_API_KEY: "key" }, false),
    ).toThrow(/AWS_REGION/);
    expect(() =>
        validateEnvironment(
            {
                AI_PROVIDER: "bedrock",
                AI_MODEL: "demo",
                AWS_REGION: "us-east-1",
                AWS_ACCESS_KEY_ID: "example",
            },
            false,
        ),
    ).toThrow(/AWS_SECRET_ACCESS_KEY/);
});
