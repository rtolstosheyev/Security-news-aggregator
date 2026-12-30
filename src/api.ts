import { z } from "zod";

import { articleId as id } from "./articleId";
export const topIdsSchema = z.array(id).max(5);
export const retryIds = z.array(id).min(1).max(100);

export const failureReason = z.enum(["source", "quota", "provider", "validation", "storage", "unknown"]);
export const summaryStatus = z.record(
    id,
    z.strictObject({
        status: z.enum(["queued", "generating", "failed", "ready"]),
        summary: z.string().optional(),
        reason: failureReason.optional(),
    }),
);

export type SummarySnapshot = z.infer<typeof summaryStatus>;
const count = z.int().nonnegative();
const state = { refreshing: z.boolean(), lastPublishedAt: z.iso.datetime().nullable(), outcome: z.string() };
export const liveSchema = z.strictObject({ status: z.literal("ok"), timestamp: z.iso.datetime() });
export const readySchema = z.strictObject({
    ...state,
    status: z.literal("ready"),
    articles: z.int().positive(),
});
const unavailable = z.strictObject({ status: z.literal("unavailable") });
export const offlineSchema = z.union([
    unavailable,
    z.strictObject({ ...state, status: z.literal("empty"), articles: z.literal(0) }),
]);
export const metricsSchema = z.strictObject({
    ...state,
    uptimeSeconds: count,
    aiRetryAfterSeconds: count,
    queue: z.strictObject({ ready: count, queued: count, generating: count, failed: count }),
    refreshes: count,
    refreshFailures: count,
    feedFailures: count,
    rankingFallbacks: count,
    rateLimited: count,
    aiCalls: count,
    inputTokens: count,
    outputTokens: count,
    summaryFailures: count,
});
function json(schema: z.ZodType) {
    return { "application/json": { schema: z.toJSONSchema(schema) } };
}
const limited = {
    description: "Request budget exhausted",
    headers: { "Retry-After": { schema: { type: "integer" } } },
};
const live = {
    get: {
        summary: "Check the HTTP listener",
        responses: { 200: { description: "Running", content: json(liveSchema) } },
    },
};

export const openapi = {
    openapi: "3.1.0",
    info: { title: "Security News Aggregator", version: "1.0.0" },
    paths: {
        "/health": live,
        "/health/live": live,
        "/health/ready": {
            get: {
                summary: "Check storage and feed availability",
                responses: {
                    200: { description: "At least one valid article", content: json(readySchema) },
                    503: { description: "Empty feed or unavailable storage", content: json(offlineSchema) },
                },
            },
        },
        "/metrics": {
            get: {
                summary: "Read in-process counters and queue totals",
                responses: {
                    200: { description: "JSON snapshot since process start", content: json(metricsSchema) },
                },
            },
        },
        "/api/top": {
            post: {
                summary: "Rank the stored feed by topic",
                responses: {
                    200: { description: "Ranked IDs", content: json(topIdsSchema) },
                    403: { description: "Cross-site POST denied" },
                    429: limited,
                    503: {
                        description: "Ranking or storage unavailable",
                        content: { ...json(unavailable), "text/plain": { schema: { type: "string" } } },
                    },
                },
            },
        },
        "/api/summaries": {
            get: {
                summary: "Read summary progress by article ID",
                responses: { 200: { description: "Current queue", content: json(summaryStatus) } },
            },
            post: {
                summary: "Retry failed articles",
                requestBody: { required: true, content: json(retryIds) },
                responses: {
                    200: { description: "Updated queue", content: json(summaryStatus) },
                    400: { description: "Invalid ID list" },
                    409: { description: "Feed refresh underway" },
                    403: { description: "Cross-site POST denied" },
                    429: limited,
                },
            },
        },
    },
};
