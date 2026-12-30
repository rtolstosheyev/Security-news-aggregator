import type { News } from "../dao/db";
import { counters, log } from "../telemetry";

type Window = { start: Date; end: Date };

export async function selectFeed(
    fresh: News[],
    cached: News[],
    window: Window,
    limit: number,
    rank: (candidates: News[]) => Promise<News[]>,
) {
    const byId = new Map<string, News>();
    for (const article of [...cached, ...fresh]) {
        if (article.published >= window.start && article.published < window.end) {
            const previous = byId.get(article.id);
            if (!previous) byId.set(article.id, article);
            else if (article.published >= previous.published) {
                byId.set(article.id, { ...previous, ...article });
            }
        }
    }
    const candidates = [...byId.values()].sort((a, b) => b.published.getTime() - a.published.getTime());
    if (!fresh.length || !candidates.length) return { outcome: "no_candidates", selection: [] };
    try {
        const selected = await rank(candidates);
        if (!selected.length) throw new Error("Empty ranking");
        return { outcome: "ranked", selection: selected.slice(0, limit) };
    } catch {
        counters.rankingFallbacks++;
        log("ranking.failed", { cached: cached.length > 0 });
        if (cached.length) return { outcome: "cached", selection: [] };
        return { outcome: "recent", selection: candidates.slice(0, limit) };
    }
}
