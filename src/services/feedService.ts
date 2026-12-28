import { parseFeed } from "@rowanmanning/feed-parser";
import { createNewsSchema, newsFactory } from "../dao/db";
import { counters, log } from "../telemetry";
import { publicText } from "./publicWeb";

export function parseArticles(xml: string, start: Date, end: Date) {
    return parseFeed(xml).items.flatMap((item) => {
        if (!item.published || item.published < start || item.published >= end) return [];
        const parsed = createNewsSchema.safeParse(item);
        return parsed.success ? [newsFactory(parsed.data)] : [];
    });
}

export async function fetchRangeDateRSS(url: string, start: Date, end: Date) {
    const before = Date.now();
    const host = new URL(url).hostname;
    try {
        const items = parseArticles(await publicText(url), start, end);
        log("feed.loaded", { host, count: items.length, durationMs: Date.now() - before });
        return items;
    } catch {
        counters.feedFailures++;
        log("feed.failed", { host, durationMs: Date.now() - before });
        return [];
    }
}
