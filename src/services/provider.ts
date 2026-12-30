import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createGoogleVertex } from "@ai-sdk/google-vertex";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createCohere } from "@ai-sdk/cohere";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createMistral } from "@ai-sdk/mistral";
import { createXai } from "@ai-sdk/xai";
import { createGateway, extractJsonMiddleware, wrapLanguageModel, type LanguageModelMiddleware } from "ai";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { Environment } from "../configs/schema";
import type { News } from "../dao/db";

// Azure's strict structured output subset excludes bounds. Keep them in the
// local Zod validators and remove them only from the outgoing JSON Schema.
const azureUnsupported = new Set([
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minItems",
    "maxItems",
    "minLength",
    "maxLength",
]);
function foundryRequest(body: Record<string, unknown>) {
    const { max_tokens, response_format, ...rest } = body;
    const format =
        response_format &&
        JSON.parse(
            JSON.stringify(response_format, (key, value) => (azureUnsupported.has(key) ? undefined : value)),
        );
    return { ...rest, max_completion_tokens: max_tokens, response_format: format };
}

// Keep Output.object parsing and Zod checks, even on text-only endpoints.
const jsonPrompt: LanguageModelMiddleware = {
    specificationVersion: "v4",
    async transformParams({ params }) {
        const { responseFormat, ...rest } = params;
        if (responseFormat?.type !== "json") return params;
        const instructions = `Return only a JSON object matching this schema: ${JSON.stringify(responseFormat.schema)}`;
        return {
            ...rest,
            prompt: params.prompt.map((message) =>
                message.role === "system"
                    ? { ...message, content: `${message.content}\n${instructions}` }
                    : message,
            ),
        };
    },
};

function adapter(
    env: Environment,
    transport: typeof fetch,
): ((id: string) => ReturnType<typeof wrapLanguageModel>) | undefined {
    const settings = {
        ...(env.AI_BASE_URL ? { baseURL: env.AI_BASE_URL.replace(/\/$/, "") } : {}),
        headers: env.AI_HEADERS_JSON,
        fetch: Object.assign(
            (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
                transport(input, { ...init, redirect: "error" }),
            { preconnect: transport.preconnect },
        ),
    };
    const apiKey = env.AI_API_KEY ?? (env.AI_PROVIDER === "groq" ? env.GROQ_API_KEY : undefined);
    const options = { ...settings, ...(apiKey ? { apiKey } : {}) };
    switch (env.AI_PROVIDER) {
        case "local":
            return undefined;
        case "openai":
            return createOpenAI(options).responses;
        case "anthropic":
            return createAnthropic(options).languageModel;
        case "google":
            return createGoogle(options).languageModel;
        case "vertex":
            return createGoogleVertex({
                ...options,
                ...(env.GOOGLE_VERTEX_PROJECT ? { project: env.GOOGLE_VERTEX_PROJECT } : {}),
                ...(env.GOOGLE_VERTEX_LOCATION ? { location: env.GOOGLE_VERTEX_LOCATION } : {}),
            }).languageModel;
        case "bedrock":
            return createAmazonBedrock({
                ...options,
                ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}),
                ...(!apiKey && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
                    ? {
                          accessKeyId: env.AWS_ACCESS_KEY_ID,
                          secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
                          ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}),
                      }
                    : {}),
            }).languageModel;
        case "cohere":
            return createCohere(options).languageModel;
        case "mistral":
            return createMistral(options).languageModel;
        case "deepseek":
            return createDeepSeek(options).languageModel;
        case "xai":
            return createXai(options).languageModel;
        case "groq":
            return createGroq(options).languageModel;
        case "gateway":
            return createGateway(options).languageModel;
        case "foundry":
        case "openai-compatible": {
            if (!settings.baseURL) throw new Error("Missing AI_BASE_URL");
            const foundry = env.AI_PROVIDER === "foundry";
            return createOpenAICompatible({
                ...settings,
                baseURL: settings.baseURL,
                name: env.AI_PROVIDER,
                ...(!foundry && apiKey ? { apiKey } : {}),
                ...(foundry && apiKey
                    ? {
                          headers: { ...settings.headers, "api-key": apiKey },
                          transformRequestBody: foundryRequest,
                      }
                    : {}),
                supportsStructuredOutputs: true,
            }).languageModel;
        }
    }
}

export function modelProvider(env: Environment, transport: typeof fetch = fetch) {
    const create = adapter(env, transport);
    if (!create) return undefined;
    return (id: string) => {
        const model = create(id);
        return env.AI_OUTPUT_MODE === "text"
            ? wrapLanguageModel({ model, middleware: [jsonPrompt, extractJsonMiddleware()] })
            : model;
    };
}

// Prefer topic matches, then recency. Literal exclusions are demoted.
export function localRanking(items: News[], topics: string, excluded: string, limit: number) {
    const phrases = (text: string) =>
        text
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    const include = phrases(topics);
    const avoid = phrases(excluded);
    return items
        .map((item) => {
            const title = item.title.toLowerCase();
            const matches = (word: string) => title.includes(word.toLowerCase());
            const keywords = include.filter(matches);
            return {
                item: { ...item, keywords },
                score: keywords.length - (avoid.some(matches) ? include.length + 1 : 0),
            };
        })
        .sort((a, b) => b.score - a.score || +b.item.published - +a.item.published)
        .slice(0, limit)
        .map((row) => row.item);
}
