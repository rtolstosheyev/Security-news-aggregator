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
    max_articles: z.int().min(1).max(100).default(20),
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

export function validateEnvironment(env: NodeJS.ProcessEnv, mail: boolean) {
    const result = z
        .object({
            GROQ_API_KEY: text,
            UPSTASH_REDIS_REST_TOKEN: text,
            UPSTASH_REDIS_REST_URL: z.url({ protocol: /^https$/ }),
            UPSTASH_REDIS_REST_KEY: text
                .default("news-prd")
                .transform((key) => (key === "news" ? "news-prd" : key)),
            USE_CACHED_FEED: z.enum(["0", "1"]).default("1"),
            PORT: z.coerce.number().int().min(1).max(65535).default(3000),
            ...(mail ? { MAIL_USERNAME: z.email(), MAIL_PASSWORD: text, MAIL_HOST: text } : {}),
        })
        .safeParse(env);
    if (!result.success) {
        const fields = result.error.issues.map((issue) => issue.path.join("."));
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
