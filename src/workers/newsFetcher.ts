import { fetchRangeDateRSS } from "../services/feedService";
import { createNewsSchema, newsFactory, type News } from "../dao/db";
import { getLatestDateAndOldestDate, getStartEndDate, TOPICS_EXCLUDED, TOPICS_JOINED } from "../configs/configProvider";
import { Cron } from "croner";
import { sendNews } from "../services/mailService";
import { NewsService } from "../services/newsService";
import { CONFIG } from "../configs/configProvider";
import { container } from "../configs/ioc";

const newsService = container.resolve<NewsService>(NewsService);

export async function processor() {
    const { start, end } = await getStartEndDate();
    const newsService = container.resolve<NewsService>(NewsService);
    // Fetch news from RSS feeds to one array
    const news: News[] = [];
    for (const url of CONFIG.feeds) {
        const rss = await fetchRangeDateRSS(url, start, end);
        for (const item of rss.items) {
            const res = createNewsSchema.safeParse(item);
            if (!res.success) {
                console.error(res.error.flatten().fieldErrors);
                continue;
            };

            const newsItem = newsFactory(res.data);
            news.push(newsItem);
        }
    }

    const oldNews = await newsService.getNews();
    const { oldestDate, latestDate } = await getLatestDateAndOldestDate();

    const datedNews = await dated_merge(oldNews, news, oldestDate, latestDate);

    if (!datedNews.length) return;

    // Keep the last published feed intact until ranking succeeds.
    const candidates = datedNews.sort((a, b) => b.published.getTime() - a.published.getTime());
    let selected: News[];
    try {
        selected = await newsService.getRelevantNews(
            candidates, TOPICS_EXCLUDED, TOPICS_JOINED, CONFIG.max_articles, CONFIG.ai_model
        );
        if (!selected.length) throw new Error("Empty ranking");
    } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode;
        console.warn("Ranking unavailable", CONFIG.ai_model, status ?? "no results",
            oldNews.length ? "keeping cached feed" : "using recent articles");
        if (oldNews.length) return;
        selected = candidates.slice(0, CONFIG.max_articles);
    }
    await newsService.setNews(selected);

}

export async function reduceNews(count: number): Promise<News[]> {
    return await newsService.getReducedNews(TOPICS_JOINED, TOPICS_EXCLUDED, count, CONFIG.ai_model);
}

export async function getNews(): Promise<News[]> {
    const news = await newsService.getNews();
    return news;
}


async function dated_merge(oldNews: News[], newNews: News[], oldestDate: Date, latestDate: Date): Promise<News[]> {
    const newsMap = new Map<string, News>();

    for (const news of newNews) {
        newsMap.set(news.id, news);
    }
    for (const news of oldNews) {
        if (news.published <= latestDate && news.published >= oldestDate) {
            newsMap.set(news.id, news);
        }
    }

    return Array.from(newsMap.values()).sort();
}

const emailConfig = CONFIG.email_notifications;

if (emailConfig.enabled) {
    const cron = new Cron(emailConfig.cron, sendNews);
    console.log(`Email notifications enabled. ${cron.getPattern()}`);
    cron.trigger();
}
