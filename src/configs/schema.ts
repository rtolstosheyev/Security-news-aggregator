import { z } from "zod";

const text = z.string().trim().min(1);
export const webUrl = z.httpUrl().refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.port;
}, "Use a public HTTP(S) URL on a default port without credentials");

const dateRange = z
    .strictObject({
        startDate: z.iso.date(),
        endDate: z.iso.date(),
    })
    .refine((value) => value.startDate <= value.endDate, "End date must follow or equal start date");

export const yamlSchema = z.strictObject({
    topics: z.array(text).min(1),
    feeds: z.array(webUrl).min(1),
    data_period: z.union([
        z.strictObject({ range: dateRange }),
        z.enum(["today", "this_week", "previous_week"]),
    ]),
    exclude_topics: z.array(text).default([]),
    max_articles: z.int().min(1).max(100).default(10),
    ai_model: text.default("qwen/qwen3.8-27b"),
    refresh_rate_minutes: z.int().min(1).max(35791).default(60),
    request_rate_mseconds: z.int().min(0).max(60000).default(1000),
    email_notifications: z
        .strictObject({
            enabled: z.boolean(),
            subscribers: z.array(z.email()).default([]),
            cron: z.string().regex(/^(\d+|\*) (\d+|\*) (\d+|\*) (\d+|\*) (\d+|\*)$/),
        })
        .refine((c) => !c.enabled || c.subscribers.length > 0, "Provide email subscribers")
        .default({ enabled: false, subscribers: [], cron: "* * * * *" }),
});

const endpoint = z.url({ protocol: /^https?$/ }).refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        (url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
});
const headers = z
    .string()
    .transform((value, ctx) => {
        try {
            return JSON.parse(value) as unknown;
        } catch {
            ctx.addIssue({ code: "custom", message: "Invalid JSON" });
            return z.NEVER;
        }
    })
    .pipe(z.record(z.string().regex(/^x-[a-z0-9-]+$/i), z.string().regex(/^[ -~]+$/)));

export function validateEnvironment(env: NodeJS.ProcessEnv, mail: boolean) {
    const values = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));
    const result = z
        .object({
            AI_PROVIDER: z
                .enum([
                    "local",
                    "openai",
                    "anthropic",
                    "google",
                    "vertex",
                    "bedrock",
                    "cohere",
                    "deepseek",
                    "xai",
                    "mistral",
                    "gateway",
                    "groq",
                    "openai-compatible",
                    "foundry",
                ])
                .default(values.GROQ_API_KEY ? "groq" : "local"),
            AI_MODEL: text.optional(),
            AI_OUTPUT_MODE: z
                .enum(["schema", "text"])
                .default(values.AI_PROVIDER === "deepseek" ? "text" : "schema"),
            AWS_REGION: text.optional(),
            AWS_ACCESS_KEY_ID: text.optional(),
            AWS_SECRET_ACCESS_KEY: text.optional(),
            AWS_SESSION_TOKEN: text.optional(),
            GOOGLE_VERTEX_PROJECT: text.optional(),
            GOOGLE_VERTEX_LOCATION: text.optional(),
            AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(45000),
            AI_BASE_URL: endpoint.optional(),
            AI_API_KEY: text.optional(),
            AI_HEADERS_JSON: headers.default({}),
            AI_SUMMARY_FALLBACK_MODEL: text.optional(),
            GROQ_API_KEY: text.optional(),
            GROQ_MODEL: text.optional(),
            GROQ_SUMMARY_FALLBACK_MODEL: text.optional(),
            STORAGE_PROVIDER: z.enum(["redis", "sqlite"]).default(values.REDIS_URL ? "redis" : "sqlite"),
            SQLITE_PATH: text.default("./news.sqlite"),
            REDIS_URL: z
                .url({ protocol: /^rediss?$/ })
                .refine((value) => {
                    if (!URL.canParse(value)) return false;
                    const url = new URL(value);
                    return (
                        Boolean(url.hostname) &&
                        !url.hash &&
                        !url.search &&
                        /^\/?[0-9]*$/.test(url.pathname) &&
                        url.port !== "0"
                    );
                })
                .optional(),
            REDIS_KEY: text.default("news-local"),
            USE_CACHED_FEED: z.enum(["0", "1"]).default("1"),
            PORT: z.coerce.number().int().min(1).max(65535).default(3000),
            ...(mail ? { MAIL_USERNAME: z.email(), MAIL_PASSWORD: text, MAIL_HOST: text } : {}),
        })
        .superRefine((v, ctx) => {
            function invalid(key: string) {
                ctx.addIssue({ code: "custom", path: [key], message: "Check provider settings" });
            }
            if (v.STORAGE_PROVIDER === "redis" && !v.REDIS_URL) invalid("REDIS_URL");
            const provider = v.AI_PROVIDER;
            if (
                !values.AI_PROVIDER &&
                (v.AI_BASE_URL || v.AI_API_KEY || v.AI_MODEL || values.AI_HEADERS_JSON)
            )
                invalid("AI_PROVIDER");
            if (provider === "local") return;
            if (provider === "groq") {
                if (!v.AI_API_KEY && !v.GROQ_API_KEY) invalid("AI_API_KEY");
                return;
            }
            if (!v.AI_MODEL) invalid("AI_MODEL");
            if (provider === "openai-compatible" || provider === "foundry") {
                if (!v.AI_BASE_URL) invalid("AI_BASE_URL");
                if (provider === "openai-compatible") return;
                if (
                    v.AI_BASE_URL &&
                    (!v.AI_BASE_URL.startsWith("https://") || !/\/openai\/v1\/?$/.test(v.AI_BASE_URL))
                )
                    invalid("AI_BASE_URL");
            }
            if (provider === "bedrock") {
                if (!v.AWS_REGION) invalid("AWS_REGION");
                if (!v.AI_API_KEY) {
                    if (!v.AWS_ACCESS_KEY_ID) invalid("AWS_ACCESS_KEY_ID");
                    if (!v.AWS_SECRET_ACCESS_KEY) invalid("AWS_SECRET_ACCESS_KEY");
                }
                return;
            }
            if (provider === "vertex" && !v.AI_API_KEY) {
                if (!v.GOOGLE_VERTEX_PROJECT) invalid("GOOGLE_VERTEX_PROJECT");
                if (!v.GOOGLE_VERTEX_LOCATION) invalid("GOOGLE_VERTEX_LOCATION");
                return;
            }
            if (!v.AI_API_KEY) invalid("AI_API_KEY");
        })
        .safeParse(values);
    if (!result.success) {
        const fields = [...new Set(result.error.issues.map((issue) => issue.path[0]))];
        throw new Error(`Missing or invalid environment settings: ${fields.join(", ")}`);
    }
    return result.data;
}

type Period = z.infer<typeof yamlSchema>["data_period"];

// Calendar arithmetic keeps local midnight stable across daylight saving changes.
export function dateWindow(period: Period, now = new Date()) {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    if (typeof period === "object") {
        const end = new Date(`${period.range.endDate}T00:00:00`);
        end.setDate(end.getDate() + 1);
        return { start: new Date(`${period.range.startDate}T00:00:00`), end };
    }
    if (period !== "today")
        start.setDate(start.getDate() - start.getDay() - (period === "previous_week" ? 7 : 0));
    const end = new Date(start);
    end.setDate(start.getDate() + (period === "today" ? 1 : 7));
    return { start, end };
}

export type Environment = ReturnType<typeof validateEnvironment>;
