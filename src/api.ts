import { z } from "zod";

export const retryIds = z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(100);

const summaryStatus = z.record(
    z.string(),
    z.object({
        status: z.enum(["queued", "generating", "failed", "ready"]),
        summary: z.string().optional(),
    }),
);

function json(schema: z.ZodType) {
    return { "application/json": { schema: z.toJSONSchema(schema) } };
}
const limited = {
    description: "Request budget exhausted",
    headers: { "Retry-After": { schema: { type: "integer" } } },
};
const live = { get: { summary: "Check the HTTP listener", responses: { 200: { description: "Running" } } } };

export const openapi = {
    openapi: "3.1.0",
    info: { title: "Security News Aggregator", version: "1.0.0" },
    paths: {
        "/health": live,
        "/health/live": live,
        "/health/ready": {
            get: {
                summary: "Check Redis and feed availability",
                responses: {
                    200: { description: "At least one valid article" },
                    503: { description: "Empty feed or unavailable storage" },
                },
            },
        },
        "/metrics": {
            get: {
                summary: "Read in-process counters and queue totals",
                responses: {
                    200: { description: "JSON snapshot since process start" },
                },
            },
        },
        "/api/top": {
            post: {
                summary: "Rank the stored feed by topic",
                responses: {
                    200: { description: "Ranked IDs", content: json(z.array(z.string()).max(5)) },
                    429: limited,
                    503: { description: "Ranking or storage unavailable" },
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
                    429: limited,
                },
            },
        },
    },
};
