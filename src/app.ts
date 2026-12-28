import { NewsComponent } from "./resources/components/News.tsx";
import { getNews, reduceNews, processor } from "./workers/newsFetcher.ts";
import { fetchNSummary, fetchSummary } from "./workers/summaryMaker.ts";
import { REFRESH_RATE_MINUTES } from "./configs/configProvider.ts";
let ranking: { key: string, ids: string[] } | undefined;
const summaries = new Map<string, Promise<string | undefined>>();

const entry = await Bun.file('src/resources/index.html').text();
const [part1, part2] = entry.split("<!--entry-->");

if (process.env.USE_CACHED_FEED !== "1" || !(await getNews()).length) await processor();
setInterval(processor, 1000 * 60 * REFRESH_RATE_MINUTES);
setInterval(fetchSummary, 1000 * 60 * REFRESH_RATE_MINUTES);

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

        if (req.method === "POST" && path === "/api/summary") {
            const id = url.searchParams.get("id");
            const item = (await getNews()).find(article => article.id === id);
            if (!item) return new Response("Article unavailable", { status: 404 });
            if (item.summary) return Response.json(item.summary);
            let pending = summaries.get(item.id);
            if (!pending) {
                pending = fetchNSummary([item])
                    .then(items => items[0]?.summary)
                    .finally(() => summaries.delete(item.id));
                summaries.set(item.id, pending);
            }
            try {
                return Response.json(await pending ?? null);
            } catch {
                return new Response("Summary unavailable", { status: 503 });
            }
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
