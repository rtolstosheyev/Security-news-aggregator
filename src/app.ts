import { NewsComponent } from "./resources/components/News.tsx";
import { getNews, reduceNews, processor } from "./workers/newsFetcher.ts";
import { SummaryQueue } from "./workers/summaryMaker.ts";
import { container } from "./configs/ioc";
import { NewsService } from "./services/newsService";
import { REFRESH_RATE_MINUTES } from "./configs/configProvider.ts";
let ranking: { key: string, ids: string[] } | undefined;
const service = container.resolve<NewsService>(NewsService);
const summaries = new SummaryQueue(async article => {
    const [result] = await service.enrichNewsWithSummaries([article]);
    return result?.summary;
});

const entry = await Bun.file('src/resources/index.html').text();
const [part1, part2] = entry.split("<!--entry-->");

if (process.env.USE_CACHED_FEED !== "1" || !(await getNews()).length) await processor();
summaries.load(await getNews());
let refreshing = false;
setInterval(async () => {
    if (refreshing) return;
    refreshing = true;
    try {
        // Finish pending Redis writes before replacing the feed.
        await summaries.idle();
        await processor();
        summaries.load(await getNews());
    } catch {
        console.error("Could not refresh the news feed");
    } finally {
        refreshing = false;
    }
}, 1000 * 60 * REFRESH_RATE_MINUTES);

const server = Bun.serve({
    idleTimeout: 255,
    async fetch(req) {
        const url = new URL(req.url);
        const path = decodeURIComponent(url.pathname);

        // Health check
        if (path === "/health") {
            return Response.json({
                status: "ok",
                timestamp: new Date().toISOString(),
            });
        }

        if (path === "/") {
            const rows = NewsComponent({ news: await getNews() }, false);
            return new Response(part1 + rows.join("") + part2, {
                headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
            });
        }

        if (req.method === "POST" && path === "/api/top") {
            const news = await getNews();
            const key = JSON.stringify(news.map(item => item.id));
            if (ranking?.key === key) return Response.json(ranking.ids);
            try {
                const ids = (await reduceNews(5)).map(item => item.id);
                if (ids.length !== Math.min(news.length, 5)) throw new Error("Incomplete ranking");
                ranking = { key, ids };
                return Response.json(ids);
            } catch {
                return new Response("Ranking unavailable", { status: 503 });
            }
        }

        if (path === "/api/summaries") {
            if (req.method === "POST") {
                if (refreshing) return new Response("Refresh in progress", { status: 409 });
                const ids = await req.json().catch(() => null);
                if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) {
                    return new Response("Expected article IDs", { status: 400 });
                }
                if (!refreshing) summaries.retry(ids);
            }
            return Response.json(summaries.snapshot(), { headers: { "Cache-Control": "no-store" } });
        }

        if (path === "/bootstrap.min.css") {
            return new Response(Bun.file("node_modules/bootstrap/dist/css/bootstrap.min.css"));
        }
        if (path === "/write-excel-file.min.js") {
            return new Response(Bun.file("node_modules/write-excel-file/bundle/write-excel-file.min.js"));
        }

        // Static files from /src/resources/*
        try {
            const safePath = path.replace(/\.\./g, "");
            const filePath = `src/resources${safePath}`;
            const file = Bun.file(filePath);

            if (!(await file.exists())) throw new Error("Not Found");

            return new Response(file, {
                headers: {
                    "Content-Type": getContentType(filePath),
                    "Cache-Control": "max-age=3600"
                }
            });
        } catch (e) {
            console.warn(`404: ${path}`);
            return new Response("Not Found", { status: 404 });
        }
    },
});

function getContentType(path: string): string {
    if (path.endsWith(".js")) return "application/javascript";
    if (path.endsWith(".css")) return "text/css";
    if (path.endsWith(".html")) return "text/html";
    return "application/octet-stream";
}

console.log(`🚀 Bun server running on ${server.url.href}`);
