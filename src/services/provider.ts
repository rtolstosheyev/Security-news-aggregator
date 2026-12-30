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

export function modelProvider(env: Environment, transport: typeof fetch = fetch) {
    if (env.AI_PROVIDER === "local") return undefined;
    if (env.AI_PROVIDER === "groq") {
        if (!env.GROQ_API_KEY) throw new Error("Missing GROQ_API_KEY");
        return createGroq({ apiKey: env.GROQ_API_KEY, fetch: transport });
    }
    if (!env.AI_BASE_URL) throw new Error("Missing AI_BASE_URL");
    const foundry = env.AI_PROVIDER === "foundry";
    return createOpenAICompatible({
        name: env.AI_PROVIDER,
        baseURL: env.AI_BASE_URL.replace(/\/$/, ""),
        ...(!foundry && env.AI_API_KEY ? { apiKey: env.AI_API_KEY } : {}),
        headers: {
            ...env.AI_HEADERS_JSON,
            ...(foundry && env.AI_API_KEY ? { "api-key": env.AI_API_KEY } : {}),
        },
        // Never forward model credentials to a redirect target.
        fetch: Object.assign(
            (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
                transport(input, { ...init, redirect: "error" }),
            { preconnect: transport.preconnect },
        ),
        ...(foundry ? { transformRequestBody: foundryRequest } : {}),
        supportsStructuredOutputs: true,
    });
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
