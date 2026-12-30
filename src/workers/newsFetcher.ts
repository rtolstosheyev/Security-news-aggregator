import { digest, type Publication } from "../dao/persistence";
import { CONFIG, PROFILE, TOPICS_EXCLUDED, TOPICS_JOINED } from "../configs/configProvider";
import { dateWindow } from "../configs/schema";
import type { News } from "../dao/db";
import { fetchRangeDateRSS } from "../services/feedService";
import { rank, repository } from "../services/newsService";
import { selectFeed } from "./selection";

export function feedPlan() {
    const window = dateWindow(CONFIG.data_period);
    const { topics, exclude_topics, feeds, ai_model, max_articles } = CONFIG;
    const fingerprint = digest([
        window,
        topics,
        exclude_topics,
        feeds,
        ai_model,
        max_articles,
        `feed-v2${PROFILE}`,
    ]);
    return { window, fingerprint };
}
export async function processor(
    cached: News[],
    meta: Publication | null,
    { window, fingerprint }: ReturnType<typeof feedPlan>,
) {
    const fresh: News[] = [];
    for (const url of CONFIG.feeds) {
        const items = await fetchRangeDateRSS(url, window.start, window.end);
        for (const item of items) fresh.push(item);
    }

    const { selection, outcome } = await selectFeed(
        fresh,
        cached,
        window,
        CONFIG.max_articles,
        (candidates) =>
            rank(candidates, TOPICS_JOINED, TOPICS_EXCLUDED, CONFIG.max_articles, CONFIG.ai_model),
    );
    if (selection.length) await repository.replace(selection, meta, fingerprint);
    return outcome;
}

export async function topIds(news: News[]) {
    const selected = await rank(news, TOPICS_JOINED, TOPICS_EXCLUDED, 5, CONFIG.ai_model, true);
    if (selected.length !== Math.min(news.length, 5)) throw new Error("Incomplete ranking");
    return selected.map((item) => item.id);
}
