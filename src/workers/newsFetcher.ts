import { CONFIG, TOPICS_EXCLUDED, TOPICS_JOINED } from "../configs/configProvider";
import { dateWindow } from "../configs/schema";
import type { News } from "../dao/db";
import { fetchRangeDateRSS } from "../services/feedService";
import { rank, repository } from "../services/newsService";
import { selectFeed } from "./selection";

export async function processor() {
    const window = dateWindow(CONFIG.data_period);
    const fresh: News[] = [];
    for (const url of CONFIG.feeds) {
        const items = await fetchRangeDateRSS(url, window.start, window.end);
        for (const item of items) fresh.push(item);
    }
    const cached = fresh.length ? await repository.find() : [];
    const { selection, outcome } = await selectFeed(
        fresh,
        cached,
        window,
        CONFIG.max_articles,
        (candidates) =>
            rank(candidates, TOPICS_JOINED, TOPICS_EXCLUDED, CONFIG.max_articles, CONFIG.ai_model),
    );
    if (selection.length) await repository.replace(selection);
    return outcome;
}

export async function topIds(news: News[]) {
    const selected = await rank(news, TOPICS_JOINED, TOPICS_EXCLUDED, 5, CONFIG.ai_model, true);
    if (selected.length !== Math.min(news.length, 5)) throw new Error("Incomplete ranking");
    return selected.map((item) => item.id);
}
